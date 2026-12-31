/**
 * POST /api/v1/mensagens-agendadas/[id]/reenviar — "Reenviar agora" de um
 * agendamento que não saiu.
 *
 * Dois casos, decididos aqui e não na tela:
 *  - a mensagem CHEGOU a existir e falhou: vai pelo reenvio de mensagem
 *    (`/messages/[id]/retry`), na mesma linha, com todas as travas dele (envio em
 *    dobro, janela de 24h, confirmação quando pode já ter chegado);
 *  - o envio parou ANTES de virar mensagem (número desconectado, quem agendou sem
 *    acesso): volta para a fila com a hora de agora, e o cron manda no próximo
 *    minuto. Quem apertou passa a responder pelo envio.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { POST as reenviarMensagem } from "@/app/api/v1/messages/[id]/retry/route";
import { podeReenviarAgendamento } from "@/lib/agendamento-mensagem/desfecho";
import { idDaOcorrencia } from "@/lib/agendamento-mensagem/envio";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { recusaParaAgendar } from "@/lib/agendamento-mensagem/permissao-do-autor";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface Linha {
  id: string;
  status: "agendada" | "encaminhada" | "falhou" | "cancelada";
  motivo: string | null;
  message_id: string | null;
  recorrencia: string;
  scheduled_at: string;
  channel_session_id: string | null;
  created_by_user_id: string | null;
  contato: { is_anonymized: boolean | null } | null;
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "mensagens_agendadas" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "id inválido.", 422, { requestId });
  const orgId = auth.org.orgId;

  // Pela SESSÃO: a RLS da conversa decide quem enxerga o agendamento.
  const sessao = await createClient();
  const { data, error } = await sessao
    .from("mensagens_agendadas")
    .select("id, status, motivo, message_id, recorrencia, scheduled_at, channel_session_id, created_by_user_id, contato:contacts(is_anonymized)")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "Erro ao ler o agendamento.", 500, { requestId });
  if (!data) return fail("not_found", "Agendamento não encontrado.", 404, { requestId });
  const ag = data as unknown as Linha;

  // O id da mensagem é determinístico (`encaminharAgendamento`): a falha não grava `message_id`.
  const idDaMensagem =
    ag.message_id ?? (ag.recorrencia === "nenhuma" ? ag.id : idDaOcorrencia(ag.id, ag.scheduled_at));
  const { data: mensagem, error: erroDaMensagem } = await sessao
    .from("messages")
    .select("id, status")
    .eq("id", idDaMensagem)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (erroDaMensagem) return fail("internal_error", "Erro ao buscar mensagem.", 500, { requestId });

  // Anonimizado: o texto virou "[redigido]", e reenviar mandaria isso ao cliente.
  if (ag.contato?.is_anonymized || !podeReenviarAgendamento({ ...ag, mensagem: mensagem ?? null })) {
    return fail("reenvio_indisponivel", "Este agendamento não pode ser reenviado.", 409, { requestId });
  }

  // Vários anexos e o envio parou no meio: o primeiro já chegou e os outros nem viraram
  // mensagem. Volta para a fila com a MESMA data, que identifica a ocorrência: o que já
  // saiu é reconhecido pelo id e não sai de novo.
  const parouNoMeio = ag.status === "falhou" && !ag.message_id && mensagem !== null && mensagem.status !== "failed";
  if (mensagem && !parouNoMeio) return reenviarMensagem(req, { params: Promise.resolve({ id: mensagem.id as string }) });

  // Daqui em diante a escrita é do service role: as duas regras que o reenvio de
  // mensagem já aplica (de quem é, e se pode responder pela conexão) valem aqui.
  if (ag.created_by_user_id !== auth.user.id && !roleAtLeast(auth.org.role, "manager")) {
    return fail("reenvio_indisponivel", "Só quem agendou ou um gestor pode reenviar.", 403, { requestId });
  }
  const recusa = await recusaParaAgendar(sessao, orgId, auth.user.id, ag.channel_session_id);
  if (recusa) return fail(recusa.codigo, recusa.mensagem, recusa.status, { requestId });

  const agora = new Date().toISOString();
  const { data: devolvida, error: erroDaFila } = await createAdminClient()
    .from("mensagens_agendadas")
    .update({
      status: "agendada",
      scheduled_at: parouNoMeio ? ag.scheduled_at : agora,
      motivo: null,
      claimed_until: null,
      tentativas: 0,
      nova_tentativa_em: null,
      created_by_user_id: auth.user.id,
      updated_at: agora,
    })
    .eq("id", id)
    .eq("organization_id", orgId)
    // Dois toques ao mesmo tempo: só o primeiro ainda encontra a situação lida.
    .eq("status", ag.status)
    .select("id")
    .maybeSingle();
  if (erroDaFila) return fail("internal_error", "Não consegui reenviar o agendamento.", 500, { requestId });
  if (!devolvida) return fail("reenvio_em_curso", "Este agendamento já está sendo reenviado.", 409, { requestId });

  void audit({
    action: "scheduled_message.updated",
    organizationId: orgId,
    actorUserId: auth.user.id,
    resourceType: "mensagens_agendadas",
    resourceId: id,
    requestId,
    metadata: { reenvio: true, scheduled_at: agora, status_anterior: ag.status, motivo_anterior: ag.motivo },
  });
  return ok({ id, status: "agendada" }, { requestId });
}
