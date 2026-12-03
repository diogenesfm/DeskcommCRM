/**
 * PATCH /api/v1/followup-de-anuncios/sugestoes/{id} — marca uma sugestão de
 * melhoria como feita, descartada ou nova de novo. Gestor e admin; a sugestão
 * precisa ser da organização da sessão.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ status: z.enum(["nova", "feita", "descartada"]) });

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "Sugestão inválida.", 422, { requestId });
  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Situação inválida.", 422, { requestId });

  const { data, error } = await createAdminClient()
    .from("sugestoes_de_melhoria")
    .update({ status: parsed.data.status, atualizado_por: auth.user.id, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", auth.org.orgId)
    .select("id");
  if (error) return fail("internal_error", "Não consegui salvar.", 500, { requestId });
  if (!data?.length) return fail("not_found", "Sugestão não encontrada.", 404, { requestId });

  void audit({
    action: "followup.sugestao_atualizada",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    resourceType: "sugestoes_de_melhoria",
    resourceId: id,
    requestId,
    metadata: { status: parsed.data.status },
  });
  return ok({ id, status: parsed.data.status }, { requestId });
}
