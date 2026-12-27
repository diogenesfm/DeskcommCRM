/** DELETE /api/v1/followup-de-anuncios/sequencias/{id} — cancela as mensagens que faltam. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { podeAgirNaConversa } from "@/lib/followup-de-anuncios/visibilidade";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const org = auth.org.orgId;
  const { id } = await ctx.params;
  const naoAchei = () => fail("not_found", "Follow-up não encontrado.", 404, { requestId });
  if (!z.uuid().safeParse(id).success) return naoAchei();

  const admin = createAdminClient();
  const { data: s, error } = await admin.from("followup_sequencias").select("conversation_id, status").eq("organization_id", org).eq("id", id).maybeSingle();
  if (error) return fail("internal_error", "Erro ao ler o follow-up.", 500, { requestId });
  try {
    if (!s || !(await podeAgirNaConversa(await createClient(), { org, userId: auth.user.id, requestId }, s.conversation_id))) return naoAchei();
  } catch (err) {
    if (err instanceof ApiError) return fail(err.code, err.message, err.status, { requestId });
    return fail("internal_error", "Não consegui conferir o acesso à conversa.", 500, { requestId });
  }
  if (s.status !== "ativa") return ok({ cancelada: false }, { requestId });

  const agora = new Date().toISOString();
  const sequencia = await admin
    .from("followup_sequencias")
    .update({ status: "cancelada", motivo: "pessoa", encerrada_em: agora })
    .eq("organization_id", org)
    .eq("id", id)
    .eq("status", "ativa");
  const mensagens = await admin
    .from("followup_sequencia_mensagens")
    .update({ status: "cancelada", updated_at: agora })
    .eq("organization_id", org)
    .eq("sequencia_id", id)
    .eq("status", "pendente");
  if (sequencia.error || mensagens.error) return fail("internal_error", "Não consegui cancelar o follow-up.", 500, { requestId });
  void audit({
    action: "followup.sequencia_cancelada",
    organizationId: org,
    actorUserId: auth.user.id,
    resourceType: "followup_sequencias",
    resourceId: id,
    requestId,
  });
  return ok({ cancelada: true }, { requestId });
}
