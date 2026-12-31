/**
 * PATCH  /api/v1/mensagens-agendadas/[id] — edita um agendamento pendente
 *        (texto, horário e o que fazer com o número fora do ar).
 * DELETE /api/v1/mensagens-agendadas/[id] — cancela um agendamento pendente, ou a nova
 *        tentativa de um que falhou.
 *
 * As duas conferem pela SESSÃO que o agendamento é visível (a policy exige a
 * conversa visível) antes de escrever com o service role.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { envioJaComecou } from "@/lib/agendamento-mensagem/envio";
import { colunasDosAnexos } from "@/lib/agendamento-mensagem/anexos";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { audit } from "@/lib/audit";
import { recusaParaAgendar } from "@/lib/agendamento-mensagem/permissao-do-autor";
import { ok, fail } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  editarAgendamentoSchema,
  midiaDoAgendamentoDaEmpresa,
  anexosDoCorpo,
  motivoDoConteudoInvalido,
  motivoRegraInvalida,
  proximoScheduledAtDaEdicao,
  regraDoCorpo,
} from "@/lib/agendamento-mensagem/schema";

export const dynamic = "force-dynamic";

/**
 * Filtro do UPDATE: o cron não está com o agendamento nas mãos. Editar ou cancelar
 * no meio do envio deixaria a linha dizendo uma coisa e a mensagem outra.
 */
function semEnvioEmCurso(): string {
  return `claimed_until.is.null,claimed_until.lt.${new Date().toISOString()}`;
}

/** O agendamento existe, é desta organização e a sessão enxerga a conversa dele? */
async function visivelPelaSessao(id: string, orgId: string): Promise<boolean | "erro"> {
  const sessao = await createClient();
  const { data, error } = await sessao
    .from("mensagens_agendadas")
    .select("id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return "erro";
  return data !== null;
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "mensagens_agendadas" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "id inválido.", 422, { requestId });

  const parsed = editarAgendamentoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Confira os campos do agendamento.", 422, {
      requestId,
      details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  const v = parsed.data;
  const anexos = anexosDoCorpo(v);
  const conteudoInvalido = motivoDoConteudoInvalido(v.body, anexos ?? []);
  if (conteudoInvalido) {
    return fail("validation_failed", "Escreva a mensagem ou anexe um arquivo.", 422, { requestId, details: { motivo: conteudoInvalido } });
  }
  if (anexos?.some((a) => !midiaDoAgendamentoDaEmpresa(a.path, auth.org.orgId))) {
    return fail("validation_failed", "Anexo inválido.", 422, { requestId, details: { motivo: "midia_fora_da_empresa" } });
  }
  const regra = regraDoCorpo(v);
  const motivo = motivoRegraInvalida(regra);
  if (motivo) return fail("validation_failed", "Confira a recorrência e as datas.", 422, { requestId, details: { motivo } });
  const proxima = proximoScheduledAtDaEdicao(regra);
  if (!proxima.ok) {
    return proxima.motivo === "serie_sem_proxima_ocorrencia"
      ? fail("validation_failed", "Esta repetição já terminou. Ajuste a data de término.", 422, { requestId, details: { motivo: proxima.motivo } })
      : fail("validation_failed", "Escolha um horário no futuro.", 422, { requestId, details: { motivo: proxima.motivo } });
  }
  const scheduledAt = proxima.scheduledAt;

  const orgId = auth.org.orgId;
  const visivel = await visivelPelaSessao(id, orgId);
  if (visivel === "erro") return fail("internal_error", "Erro ao ler o agendamento.", 500, { requestId });
  if (!visivel) return fail("not_found", "Agendamento não encontrado, já terminado ou saindo agora.", 404, { requestId });

  // Trocar o texto é escrever ao cliente: pede a mesma permissão do envio.
  const sessao = await createClient();
  const { data: doCanal } = await sessao
    .from("mensagens_agendadas")
    .select("channel_session_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  const recusa = await recusaParaAgendar(sessao, orgId, auth.user.id, doCanal?.channel_session_id);
  if (recusa) return fail(recusa.codigo, recusa.mensagem, recusa.status, { requestId });

  const admin = createAdminClient();
  // Um envio com vários anexos pode ter parado no meio. Trocar o conteúdo agora
  // repetiria o que já chegou ou perderia a troca: dá para cancelar o que falta.
  const comecou = await envioJaComecou(admin, orgId, id);
  if (comecou === "erro") return fail("internal_error", "Erro ao ler o agendamento.", 500, { requestId });
  if (comecou) {
    return fail("conflict", "Parte desta mensagem já foi enviada. Cancele o que falta e crie outra.", 409, { requestId });
  }

  const { data, error } = await admin
    .from("mensagens_agendadas")
    .update({
      title: v.title ?? null,
      body: v.body,
      scheduled_at: scheduledAt,
      recorrencia: v.recorrencia,
      intervalo_dias: v.recorrencia === "a_cada_n_dias" ? (v.intervalo_dias ?? null) : null,
      inicio_local: v.inicio_local,
      termino_local: v.termino_local ?? null,
      tz: v.tz,
      se_desconectado: v.se_desconectado,
      // `undefined` = a tela não mexeu nos anexos; lista vazia = tirou.
      ...(anexos ? colunasDosAnexos(anexos) : {}),
      // Conteúdo e horário novos: a contagem de tentativas do anterior não vale mais.
      tentativas: 0,
      nova_tentativa_em: null,
      // Quem escreveu por último responde pelo envio: a autoria e a conferência de
      // acesso na hora de enviar seguem essa pessoa, não quem criou.
      created_by_user_id: auth.user.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("status", "agendada")
    .or(semEnvioEmCurso())
    .select("id, scheduled_at, status")
    .maybeSingle();
  if (error) return fail("internal_error", "Não consegui salvar a edição.", 500, { requestId });
  if (!data) return fail("not_found", "Agendamento não encontrado, já terminado ou saindo agora.", 404, { requestId });

  void audit({
    action: "scheduled_message.updated",
    organizationId: orgId,
    actorUserId: auth.user.id,
    resourceType: "mensagens_agendadas",
    resourceId: id,
    requestId,
    metadata: { scheduled_at: scheduledAt, recorrencia: v.recorrencia },
  });
  return ok(data, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "mensagens_agendadas" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "id inválido.", 422, { requestId });

  const orgId = auth.org.orgId;
  const visivel = await visivelPelaSessao(id, orgId);
  if (visivel === "erro") return fail("internal_error", "Erro ao ler o agendamento.", 500, { requestId });
  if (!visivel) return fail("not_found", "Agendamento não encontrado, já terminado ou saindo agora.", 404, { requestId });

  const { data, error } = await createAdminClient()
    .from("mensagens_agendadas")
    .update({ status: "cancelada", motivo: "cancelada_pelo_atendente", nova_tentativa_em: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", orgId)
    // Pendente, ou que falhou e ainda vai tentar de novo (`podeCancelarAgendamento`).
    .or("status.eq.agendada,and(status.in.(encaminhada,falhou),nova_tentativa_em.not.is.null)")
    .or(semEnvioEmCurso())
    .select("id");
  if (error) return fail("internal_error", "Não consegui cancelar o agendamento.", 500, { requestId });
  if (!data?.length) return fail("not_found", "Agendamento não encontrado, já terminado ou saindo agora.", 404, { requestId });

  void audit({
    action: "scheduled_message.cancelled",
    organizationId: orgId,
    actorUserId: auth.user.id,
    resourceType: "mensagens_agendadas",
    resourceId: id,
    requestId,
  });
  return ok({ id, status: "cancelada" }, { requestId });
}
