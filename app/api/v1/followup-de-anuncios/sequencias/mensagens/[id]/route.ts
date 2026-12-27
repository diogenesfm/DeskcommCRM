/**
 * POST /api/v1/followup-de-anuncios/sequencias/mensagens/{id}
 *   { acao: "enviar", texto } — a pessoa leu, ajustou e mandou esta mensagem.
 *   { acao: "pular" }         — esta não vai; a próxima segue no prazo dela.
 *
 * O envio é o da caixa de entrada (`sendMessageHandler`, com o client da sessão):
 * valem a permissão da conexão, o bloqueio do contato e a janela do canal. O id
 * da mensagem do follow-up é o da linha em `messages`, e quem envia reserva a
 * linha antes: dois cliques, ou duas pessoas ao mesmo tempo, são um envio só.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { lerConfig } from "@/lib/followup-de-anuncios/config";
import { MOTIVOS_DO_FIM, prazosDepoisDoEnvio } from "@/lib/followup-de-anuncios/sequencia";
import { encerrarFollowups, relogioDaEmpresa, type MensagemDaSequencia } from "@/lib/followup-de-anuncios/sequencia-banco";
import { podeAgirNaConversa } from "@/lib/followup-de-anuncios/visibilidade";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { assumirConversaAposEnvio } from "@/lib/inbox/assumir-conversa-apos-envio";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Reserva mais velha que isto é de um envio que morreu no meio: pode ser retomada. */
const RESERVA_VENCE_MS = 2 * 60_000;

const corpoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("enviar"), texto: z.string().trim().min(1).max(4096) }),
  z.object({ acao: z.literal("pular") }),
]);

interface Linha {
  sequencia: {
    id: string;
    conversation_id: string;
    status: string;
    motivo: keyof typeof MOTIVOS_DO_FIM | null;
    mensagens: MensagemDaSequencia[];
  };
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const org = auth.org.orgId;
  const { id } = await ctx.params;
  const naoAchei = () => fail("not_found", "Mensagem não encontrada.", 404, { requestId });
  if (!z.uuid().safeParse(id).success) return naoAchei();
  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) return fail("validation_failed", "Escreva a mensagem antes de enviar.", 422, { requestId });

  const admin = createAdminClient();
  const sessao = await createClient();
  const ler = async () => {
    const { data, error } = await admin
      .from("followup_sequencia_mensagens")
      .select(
        "sequencia:followup_sequencias!inner(id, conversation_id, status, motivo, mensagens:followup_sequencia_mensagens(id, ordem, apos_horas, vence_em, texto, status))",
      )
      .eq("organization_id", org)
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as unknown as Linha | null)?.sequencia ?? null;
  };

  try {
    let s = await ler();
    if (!s || !(await podeAgirNaConversa(sessao, { org, userId: auth.user.id, requestId }, s.conversation_id))) return naoAchei();
    // O cliente pode ter respondido depois que a lista abriu: confere de novo antes de mandar.
    if (await encerrarFollowups(admin, org, s.conversation_id)) s = (await ler()) ?? s;

    const esta = s.mensagens.find((m) => m.id === id);
    if (!esta) return naoAchei();
    if (esta.status === "enviada") return ok({ enviada: true, faltam: s.mensagens.filter((m) => m.status === "pendente").length }, { requestId });
    if (s.status !== "ativa" || (esta.status !== "pendente" && esta.status !== "enviando")) {
      const porque = s.motivo ? ` ${MOTIVOS_DO_FIM[s.motivo]}.` : "";
      return fail("conflict", `Este follow-up foi encerrado.${porque}`, 409, { requestId, details: { motivo: s.motivo } });
    }
    if (s.mensagens.some((m) => m.status === "pendente" && m.ordem < esta.ordem)) {
      return fail("conflict", "Há uma mensagem anterior deste follow-up esperando.", 409, { requestId });
    }

    const agora = new Date();
    if (corpo.data.acao === "enviar") {
      const texto = corpo.data.texto;
      const vencida = new Date(agora.getTime() - RESERVA_VENCE_MS).toISOString();
      const { data: reserva, error: erroDaReserva } = await admin
        .from("followup_sequencia_mensagens")
        .update({ status: "enviando", updated_at: agora.toISOString() })
        .eq("organization_id", org)
        .eq("id", id)
        .or(`status.eq.pendente,and(status.eq.enviando,updated_at.lt.${vencida})`)
        .select("id");
      if (erroDaReserva) throw new Error(`reserva: ${erroDaReserva.message}`);
      if (!reserva?.length) return fail("conflict", "Esta mensagem já está sendo enviada.", 409, { requestId });
      const soltar = (dados: Record<string, unknown>) =>
        admin.from("followup_sequencia_mensagens").update({ status: "pendente", ...dados }).eq("organization_id", org).eq("id", id).eq("status", "enviando");

      const enviada = await sendMessageHandler(
        sessao,
        {
          organization_id: org,
          actor: { type: "user", id: auth.user.id },
          requestId,
          idioma: auth.user.idioma,
          internalMessageId: id,
        },
        { conversation_id: s.conversation_id, type: "text", body: texto, metadata: { source: "followup_sequencia" } },
      ).catch(async (err: unknown) => {
        // Recusa clara (bloqueio, janela, permissão) devolve a mensagem; erro desconhecido espera a reserva vencer.
        if (err instanceof ApiError && err.status < 500) await soltar({});
        throw err;
      });
      if (enviada.status === "failed") {
        // O id desta linha já é o da tentativa que falhou: sem trocar, tentar de novo devolveria a mesma falha.
        await soltar({ id: randomUUID(), texto });
        return fail("unprocessable", "A mensagem não saiu. Confira a conexão e tente de novo.", 422, { requestId });
      }
      const marcar = (dados: Record<string, unknown>) =>
        admin
          .from("followup_sequencia_mensagens")
          .update({ status: "enviada", enviada_em: agora.toISOString(), enviada_por: auth.user.id, updated_at: agora.toISOString(), ...dados })
          .eq("organization_id", org)
          .eq("id", id);
      const { data: marcada, error } = await marcar({ texto }).eq("status", "enviando").select("id");
      if (error) throw new Error(`marcar enviada: ${error.message}`);
      // A reserva caiu durante o envio (contato anonimizado): registra que saiu, sem regravar o texto redigido.
      if (!marcada?.length) {
        const { error: erroDoRegistro } = await marcar({});
        if (erroDoRegistro) throw new Error(`registrar envio: ${erroDoRegistro.message}`);
      }
      await assumirConversaAposEnvio({
        supabase: sessao,
        organizationId: org,
        actor: { type: "user", id: auth.user.id },
        requestId,
        via: "session",
        conversationId: enviada.conversation_id,
        status: enviada.status,
      });
    } else {
      const { error } = await admin
        .from("followup_sequencia_mensagens")
        .update({ status: "pulada", updated_at: agora.toISOString() })
        .eq("organization_id", org)
        .eq("id", id)
        .eq("status", "pendente");
      if (error) throw new Error(`pular: ${error.message}`);
    }

    const faltam = s.mensagens.filter((m) => m.status === "pendente" && m.id !== id);
    if (!faltam.length) {
      await admin
        .from("followup_sequencias")
        .update({ status: "concluida", encerrada_em: agora.toISOString() })
        .eq("organization_id", org)
        .eq("id", s.id)
        .eq("status", "ativa");
    } else if (corpo.data.acao === "enviar") {
      const cfg = await lerConfig(admin, org);
      const novos = prazosDepoisDoEnvio(
        { apos_horas: esta.apos_horas, em: agora.getTime() },
        faltam.map((m) => ({ id: m.id, apos_horas: m.apos_horas, vence_em: Date.parse(m.vence_em) })),
        await relogioDaEmpresa(admin, org, cfg.tz),
      );
      await Promise.all(
        novos.map((n) =>
          admin
            .from("followup_sequencia_mensagens")
            .update({ vence_em: new Date(n.vence_em).toISOString() })
            .eq("organization_id", org)
            .eq("id", n.id)
            .eq("status", "pendente"),
        ),
      );
    }
    void audit({
      action: corpo.data.acao === "enviar" ? "followup.mensagem_enviada" : "followup.mensagem_pulada",
      organizationId: org,
      actorUserId: auth.user.id,
      resourceType: "followup_sequencias",
      resourceId: s.id,
      requestId,
      metadata: { ordem: esta.ordem, editada: corpo.data.acao === "enviar" && corpo.data.texto !== esta.texto },
    });
    return ok({ enviada: corpo.data.acao === "enviar", faltam: faltam.length }, { requestId });
  } catch (err) {
    if (err instanceof ApiError) return fail(err.code, err.message, err.status, { requestId });
    logger.error("[followup] envio falhou", { requestId, erro: err instanceof Error ? err.message : String(err) });
    return fail("internal_error", "Não consegui concluir agora. Abra a conversa e confira se a mensagem saiu.", 500, { requestId });
  }
}
