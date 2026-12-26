/**
 * GET /api/v1/avisos-de-pendencia — a configuração, as conexões, os usuários, a equipe e os últimos avisos.
 * PUT /api/v1/avisos-de-pendencia — grava a configuração e o papel de cada pessoa nos avisos.
 *
 * Só admin. Toda conexão, pessoa e usuário do corpo é conferido contra a própria
 * organização antes de gravar. Desenho: docs/specs/avisos-de-pendencia.md.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { lerMembrosDosAvisos } from "@/lib/avisos-equipe/pendencias-rotina";
import { capabilitiesOf, transportaMensagem } from "@/lib/channels/capabilities";
import { CHANNEL_SESSION_REF_COLUMNS } from "@/lib/channels/session-ref";
import { candidatosParaConversaNova, type CanalObservado } from "@/lib/channels/conversa-nova";
import { canalDesativado } from "@/lib/channels/desativado";
import { lerEstadoDoCanal, nomeDoCanal } from "@/lib/channels/estado";
import { samePhone } from "@/lib/channels/phone-variants";
import { lerHorarioComercial } from "@/lib/horario-comercial/horario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({
  ativo: z.boolean(),
  channel_session_id: z.uuid().nullable(),
  sem_resposta: z.boolean(),
  abertura: z.boolean(),
  resumo_do_gestor: z.boolean(),
  membros: z
    .array(
      z.object({
        id: z.uuid(),
        user_id: z.uuid().nullable(),
        gestor: z.boolean(),
        recebe_pendencias: z.boolean(),
        conexoes: z.array(z.uuid()).max(20),
      }),
    )
    .max(100),
});

type Admin = ReturnType<typeof createAdminClient>;
type Canal = CanalObservado & { display_name: string | null; phone_number: string | null };

async function lerCanais(admin: Admin, org: string) {
  const { data, error } = await admin
    .from("channel_sessions")
    .select(`id, status, display_name, phone_number, metadata, archived_at, ${CHANNEL_SESSION_REF_COLUMNS}`)
    .eq("organization_id", org)
    .is("archived_at", null)
    .order("created_at");
  if (error) throw new Error(error.message);
  const ativos = ((data ?? []) as unknown as Canal[]).filter((c) => transportaMensagem(c.provider) && !canalDesativado(c.metadata ?? null));
  // Só envia quem manda texto livre a qualquer hora: o aviso não espera a pessoa escrever antes.
  const enviam = new Set(
    candidatosParaConversaNova(ativos)
      .filter((c) => capabilitiesOf(c.provider as Parameters<typeof capabilitiesOf>[0]).freeformOutsideWindow)
      .map((c) => c.id),
  );
  return ativos.map((c) => ({
    id: c.id,
    nome: nomeDoCanal(c),
    telefone: c.phone_number,
    conectada: lerEstadoDoCanal(c.status).utilizavel,
    envia: enviam.has(c.id),
  }));
}

async function lerUsuarios(admin: Admin, org: string) {
  const { data, error } = await admin.from("user_organizations").select("user_id").eq("organization_id", org).is("revoked_at", null).limit(200);
  if (error) throw new Error(error.message);
  const ids = (data ?? []).map((u) => String(u.user_id));
  const nomes = await nomesDosAtendentesCom(admin, org, ids);
  return ids.map((id) => ({ id, nome: nomes.get(id) ?? null })).sort((a, b) => (a.nome ?? "~").localeCompare(b.nome ?? "~", "pt-BR"));
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "avisos_de_pendencia" });
  if (!auth.ok) return auth.response;
  const org = auth.org.orgId;
  const admin = createAdminClient();
  try {
    const [config, empresa, envios, canais, usuarios, membros] = await Promise.all([
      admin
        .from("avisos_de_pendencia_config")
        .select("ativo, channel_session_id, sem_resposta, abertura, resumo_do_gestor, ligado_em")
        .eq("organization_id", org)
        .maybeSingle(),
      admin.from("organizations").select("settings").eq("id", org).single(),
      admin
        .from("avisos_de_pendencia_envios")
        .select("id, tipo, clientes, tarefas, created_at, membro:equipe_avisos(nome), mensagem:mensagens_agendadas(status)")
        .eq("organization_id", org)
        .order("created_at", { ascending: false })
        .limit(20),
      lerCanais(admin, org),
      lerUsuarios(admin, org),
      lerMembrosDosAvisos(admin, org),
    ]);
    for (const r of [config, empresa, envios]) if (r.error) throw new Error(r.error.message);
    return ok(
      {
        config: config.data ?? { ativo: false, channel_session_id: null, sem_resposta: true, abertura: true, resumo_do_gestor: true, ligado_em: null },
        meta_minutos: lerHorarioComercial(empresa.data?.settings)?.meta_minutos ?? null,
        canais,
        usuarios,
        membros,
        envios: ((envios.data ?? []) as unknown as {
          id: string;
          tipo: string;
          clientes: number;
          tarefas: number;
          created_at: string;
          membro: { nome: string } | null;
          mensagem: { status: string } | null;
        }[]).map(({ membro, mensagem, ...e }) => ({ ...e, nome: membro?.nome ?? null, situacao: mensagem?.status ?? null })),
      },
      { requestId },
    );
  } catch {
    return fail("internal_error", "Erro ao ler os avisos de pendência.", 500, { requestId });
  }
}

export async function PUT(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "avisos_de_pendencia" });
  if (!auth.ok) return auth.response;
  const org = auth.org.orgId;
  const invalido = (mensagem: string, motivo: string) => fail("validation_failed", mensagem, 422, { requestId, details: { motivo } });

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return invalido("Confira a configuração.", "corpo_invalido");
  const v = parsed.data;
  const admin = createAdminClient();

  try {
    const [canais, usuarios, membros, empresa, anterior] = await Promise.all([
      lerCanais(admin, org),
      lerUsuarios(admin, org),
      lerMembrosDosAvisos(admin, org),
      admin.from("organizations").select("settings").eq("id", org).single(),
      admin.from("avisos_de_pendencia_config").select("ativo, ligado_em").eq("organization_id", org).maybeSingle(),
    ]);
    if (empresa.error || anterior.error) throw new Error("leitura");

    const doCanal = new Map(canais.map((c) => [c.id, c]));
    const daEquipe = new Map(membros.map((m) => [m.id, m]));
    const daEmpresa = new Set(usuarios.map((u) => u.id));
    const quemEnvia = v.channel_session_id ? doCanal.get(v.channel_session_id) : undefined;
    if (v.channel_session_id && !quemEnvia?.envia) return invalido("Escolha uma conexão que possa enviar os avisos.", "conexao_invalida");
    if (v.ativo && !quemEnvia) return invalido("Escolha a conexão que envia os avisos.", "sem_conexao");
    if (v.ativo && !lerHorarioComercial(empresa.data?.settings)) {
      return invalido("Preencha antes o horário comercial e a meta de resposta, em Configurações › Atendimento.", "sem_horario");
    }
    if (v.membros.some((m) => !daEquipe.has(m.id))) return invalido("Alguém da lista não está mais ativo na equipe.", "membro_inativo");
    if (v.membros.some((m) => m.user_id && !daEmpresa.has(m.user_id))) return invalido("Escolha usuários desta empresa.", "usuario_invalido");
    const usados = v.membros.map((m) => m.user_id).filter((u): u is string => u !== null);
    if (new Set(usados).size !== usados.length) return invalido("O mesmo usuário está em duas pessoas da equipe.", "usuario_repetido");
    if (v.membros.some((m) => m.conexoes.some((c) => !doCanal.has(c)))) return invalido("Escolha conexões desta empresa.", "conexao_invalida");
    const mesmoNumero = v.membros.find((m) => m.recebe_pendencias && quemEnvia?.telefone && samePhone(daEquipe.get(m.id)!.telefone, quemEnvia.telefone));
    if (mesmoNumero) {
      return invalido(`${daEquipe.get(mesmoNumero.id)!.nome} usa o mesmo número que envia os avisos. Cadastre outro número ou escolha outra conexão.`, "mesmo_numero");
    }

    const agora = new Date().toISOString();
    // Solta os usuários primeiro: trocar dois de lugar esbarraria na regra de um cadastro por usuário.
    const ids = v.membros.map((m) => m.id);
    if (ids.length) {
      const soltos = await admin.from("equipe_avisos").update({ user_id: null }).eq("organization_id", org).in("id", ids);
      if (soltos.error) throw new Error(soltos.error.message);
      const deOutros = usados.length
        ? await admin.from("equipe_avisos").update({ user_id: null }).eq("organization_id", org).in("user_id", usados)
        : { error: null };
      if (deOutros.error) throw new Error(deOutros.error.message);
      const gravacoes = await Promise.all(
        v.membros.map((m) =>
          admin
            .from("equipe_avisos")
            .update({ user_id: m.user_id, gestor: m.gestor, recebe_pendencias: m.recebe_pendencias, updated_at: agora })
            .eq("organization_id", org)
            .eq("id", m.id),
        ),
      );
      const limpas = await admin.from("equipe_conexoes").delete().eq("organization_id", org).in("membro_id", ids);
      const linhas = v.membros.flatMap((m) =>
        [...new Set(m.conexoes)].map((c) => ({ organization_id: org, membro_id: m.id, channel_session_id: c })),
      );
      const novas = linhas.length ? await admin.from("equipe_conexoes").insert(linhas) : { error: null };
      const erro = [...gravacoes, limpas, novas].find((r) => r.error)?.error;
      if (erro) throw new Error(erro.message);
    }

    const { error } = await admin.from("avisos_de_pendencia_config").upsert(
      {
        organization_id: org,
        ativo: v.ativo,
        channel_session_id: v.channel_session_id,
        sem_resposta: v.sem_resposta,
        abertura: v.abertura,
        resumo_do_gestor: v.resumo_do_gestor,
        ligado_em: v.ativo ? (anterior.data?.ativo && anterior.data.ligado_em ? anterior.data.ligado_em : agora) : null,
        configurado_por: auth.user.id,
        updated_at: agora,
      },
      { onConflict: "organization_id" },
    );
    if (error) throw new Error(error.message);
  } catch {
    return fail("internal_error", "Não consegui salvar a configuração.", 500, { requestId });
  }

  void audit({
    action: "avisos_de_pendencia.config_updated",
    organizationId: org,
    actorUserId: auth.user.id,
    resourceType: "avisos_de_pendencia_config",
    resourceId: auth.org.orgId,
    requestId,
    metadata: { ativo: v.ativo, recebem: v.membros.filter((m) => m.recebe_pendencias).length },
  });
  return ok({ salvo: true }, { requestId });
}
