/**
 * GET  /api/v1/avisos-equipe — os lotes de aviso à equipe, do mais novo para o mais antigo.
 * POST /api/v1/avisos-equipe — cria um aviso para várias pessoas da equipe.
 *
 * Um aviso para N pessoas vira N linhas de `mensagens_agendadas`, ligadas pelo
 * `lote_id`, cada uma na conversa da pessoa. O disparo é o de sempre (o cron de
 * mensagens agendadas, a caixa de saída, o ritmo do canal e a auditoria): este
 * arquivo só abre as conversas e grava as linhas. Desenho:
 * docs/specs/avisos-e-relatorios-da-equipe.md, seção 2.
 *
 * Não confundir com `/api/v1/avisos` (aviso por notificação push do módulo Avisos).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  horarioNoFuturo,
  motivoRegraInvalida,
  primeiraOcorrenciaIso,
  regraDoCorpo,
} from "@/lib/agendamento-mensagem/schema";
import { comVariacao } from "@/lib/agendamento-mensagem/variacao";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";
import { criarAvisoSchema, iniciosDoLote, midiaDaEmpresa, personalizar } from "@/lib/avisos-equipe/lote";
import { listarLotes } from "@/lib/avisos-equipe/lista";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "avisos_equipe" });
  if (!auth.ok) return auth.response;
  const { lotes, erro } = await listarLotes(createAdminClient(), auth.org.orgId);
  if (erro) return fail("internal_error", "Erro ao listar os avisos.", 500, { requestId });
  return ok(lotes, { requestId });
}

interface Membro {
  id: string;
  nome: string;
  telefone: string;
  contact_id: string | null;
}

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "avisos_equipe" });
  if (!auth.ok) return auth.response;
  const orgId = auth.org.orgId;

  const parsed = criarAvisoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Confira os campos do aviso.", 422, {
      requestId,
      details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  const v = parsed.data;
  if (v.midia && !midiaDaEmpresa(v.midia.path, orgId)) {
    return fail("validation_failed", "Anexo inválido.", 422, { requestId, details: { motivo: "midia_fora_da_empresa" } });
  }
  const regra = regraDoCorpo(v);
  const motivo = motivoRegraInvalida(regra);
  if (motivo) return fail("validation_failed", "Confira a recorrência e as datas.", 422, { requestId, details: { motivo } });
  if (!horarioNoFuturo(primeiraOcorrenciaIso(regra))) {
    return fail("validation_failed", "Escolha um horário no futuro.", 422, { requestId, details: { motivo: "horario_no_passado" } });
  }

  const admin = createAdminClient();
  const pedidos = [...new Set(v.membros)];
  const { data: lidos, error: erroMembros } = await admin
    .from("equipe_avisos")
    .select("id, nome, telefone, contact_id")
    .eq("organization_id", orgId)
    .eq("ativo", true)
    .is("arquivado_em", null)
    .in("id", pedidos);
  if (erroMembros) return fail("internal_error", "Erro ao ler a equipe.", 500, { requestId });
  // Na ordem em que a tela mandou: é a ordem dos horários espaçados.
  const porId = new Map(((lidos ?? []) as Membro[]).map((m) => [m.id, m]));
  const destinatarios = pedidos.map((id) => porId.get(id)).filter((m): m is Membro => m !== undefined);
  if (destinatarios.length !== pedidos.length) {
    return fail("validation_failed", "Alguém da lista não está mais ativo na equipe.", 422, {
      requestId,
      details: { motivo: "membro_inativo" },
    });
  }

  const loteId = randomUUID();
  const inicios = iniciosDoLote(v.inicio_local, destinatarios.length);
  const criados: string[] = [];
  const falhas: { membro_id: string; motivo: string }[] = [];

  for (const [i, m] of destinatarios.entries()) {
    let conversa: { conversation_id: string; contact_id: string; channel_session_id: string };
    try {
      const aberta = await openSharedContactConversation(admin, orgId, {
        phone_number: m.telefone,
        name: m.nome,
        phone_whatsapp: "sim",
        ...(v.channel_session_id ? { channel_session_id: v.channel_session_id } : {}),
      });
      const { data: c, error: e } = await admin
        .from("conversations")
        .select("channel_session_id")
        .eq("organization_id", orgId)
        .eq("id", aberta.conversation_id)
        .single();
      if (e || !c?.channel_session_id) throw new Error("conversa_sem_canal");
      conversa = { ...aberta, channel_session_id: c.channel_session_id as string };
    } catch (err) {
      falhas.push({ membro_id: m.id, motivo: err instanceof Error ? err.message : "conversa_nao_aberta" });
      continue;
    }
    if (m.contact_id !== conversa.contact_id) {
      await admin.from("equipe_avisos").update({ contact_id: conversa.contact_id }).eq("id", m.id).eq("organization_id", orgId);
    }
    const inicio = inicios[i] as string;
    const { data: linha, error } = await admin
      .from("mensagens_agendadas")
      .insert({
        organization_id: orgId,
        conversation_id: conversa.conversation_id,
        contact_id: conversa.contact_id,
        channel_session_id: conversa.channel_session_id,
        title: null,
        body: personalizar(v.body, m.nome),
        // A régua (`inicio_local`) fica limpa; só o envio desta ocorrência é sorteado.
        scheduled_at: comVariacao(primeiraOcorrenciaIso(regraDoCorpo({ ...v, inicio_local: inicio })), v.variacao_min),
        variacao_min: v.variacao_min,
        recorrencia: v.recorrencia,
        intervalo_dias: v.recorrencia === "a_cada_n_dias" ? (v.intervalo_dias ?? null) : null,
        inicio_local: inicio,
        termino_local: v.termino_local ?? null,
        tz: v.tz,
        se_desconectado: v.se_desconectado,
        created_by_user_id: auth.user.id,
        lote_id: loteId,
        midia_path: v.midia?.path ?? null,
        midia_tipo: v.midia?.tipo ?? null,
        midia_mime: v.midia?.mime ?? null,
        midia_nome: v.midia?.nome ?? null,
        midia_tamanho: v.midia?.tamanho ?? null,
        como_voz: v.midia?.como_voz ?? false,
      })
      .select("id")
      .single();
    if (error || !linha) {
      logger.error("[avisos-equipe] agendamento não gravado", { lote: loteId, erro: error?.message });
      falhas.push({ membro_id: m.id, motivo: "agendamento_nao_gravado" });
      continue;
    }
    criados.push(linha.id as string);
  }

  if (criados.length === 0) {
    return fail("unprocessable", "Nenhum aviso foi agendado.", 422, { requestId, details: { falhas } });
  }

  void audit({
    action: "aviso.lote_criado",
    organizationId: orgId,
    actorUserId: auth.user.id,
    resourceType: "mensagens_agendadas",
    resourceId: loteId,
    requestId,
    metadata: {
      quantidade: criados.length,
      falhas: falhas.length,
      midia: v.midia?.tipo ?? null,
      recorrencia: v.recorrencia,
      variacao_min: v.variacao_min,
    },
  });
  return ok({ lote_id: loteId, agendados: criados.length, falhas }, { requestId });
}
