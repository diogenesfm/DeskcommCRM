/** PUT /api/v1/programas/responsavel {responsavel_id} : quem recebe as solicitações. Só gestor. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpo = z.object({ responsavel_id: z.uuid().nullable() });

export async function PUT(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "programas" });
  if (!auth.ok) return auth.response;
  const org = auth.org.orgId;
  const fechada = await funcaoFechada("programas", org, requestId);
  if (fechada) return fechada;
  const lido = corpo.safeParse(await req.json().catch(() => null));
  if (!lido.success) return fail("validation_failed", "Escolha uma pessoa da equipe.", 422, { requestId });
  const admin = createAdminClient();
  if (lido.data.responsavel_id) {
    // Só quem pode responder recebe: gestor ou administrador ativo desta empresa.
    const { data, error } = await admin
      .from("user_organizations").select("user_id").eq("organization_id", org).eq("user_id", lido.data.responsavel_id).in("role", ["manager", "admin"]).is("revoked_at", null).maybeSingle();
    if (error) return fail("internal_error", "Não consegui salvar.", 500, { requestId });
    if (!data) return fail("validation_failed", "Escolha um gestor ou administrador da equipe.", 422, { requestId });
  }
  const { error } = await admin.from("programas_config").upsert({ organization_id: org, responsavel_id: lido.data.responsavel_id, updated_at: new Date().toISOString() });
  if (error) return fail("internal_error", "Não consegui salvar.", 500, { requestId });
  void audit({ action: "programas.responsavel_alterado", organizationId: org, actorUserId: auth.user.id, resourceType: "programas_config", resourceId: auth.org.orgId, requestId, metadata: { responsavel_id: lido.data.responsavel_id } });
  return ok({ salvo: true }, { requestId });
}
