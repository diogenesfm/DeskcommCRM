/**
 * DELETE /api/v1/avisos-equipe/:lote — cancela o que ainda está agendado no lote.
 *
 * O que já saiu não volta; o que está agendado (inclusive as próximas
 * ocorrências de uma série) passa a `cancelada`, com o motivo `lote_cancelado`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ lote: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "avisos_equipe" });
  if (!auth.ok) return auth.response;
  const { lote: loteId } = await ctx.params;
  if (!z.uuid().safeParse(loteId).success) return fail("not_found", "Aviso não encontrado.", 404, { requestId });

  const { data, error } = await createAdminClient()
    .from("mensagens_agendadas")
    .update({ status: "cancelada", motivo: "lote_cancelado", claimed_until: null, updated_at: new Date().toISOString() })
    .eq("organization_id", auth.org.orgId)
    .eq("lote_id", loteId)
    .eq("status", "agendada")
    .select("id");
  if (error) return fail("internal_error", "Não consegui cancelar o aviso.", 500, { requestId });

  void audit({
    action: "aviso.lote_cancelado",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    resourceType: "mensagens_agendadas",
    resourceId: loteId,
    requestId,
    metadata: { canceladas: data?.length ?? 0 },
  });
  return ok({ lote_id: loteId, canceladas: data?.length ?? 0 }, { requestId });
}
