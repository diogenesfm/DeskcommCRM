/** PUT e DELETE /api/v1/programas/{id} : corrige ou tira um programa da lista. Só gestor. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { programaSchema } from "@/lib/programas/esquema";
import { chaveDoPrograma } from "@/lib/programas/lista";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, ctx: Ctx): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "programas" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("programas", auth.org.orgId, requestId);
  if (fechada) return fechada;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("not_found", "Programa não encontrado.", 404, { requestId });
  const lido = programaSchema.safeParse(await req.json().catch(() => null));
  if (!lido.success) return fail("validation_failed", "Confira o programa: o nome é obrigatório e o site precisa ser um endereço da web.", 422, { requestId });
  const { data, error } = await createAdminClient()
    .from("programas")
    .update({ ...lido.data, chave: chaveDoPrograma(lido.data.nome, lido.data.versoes), updated_at: new Date().toISOString() })
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error?.code === "23505") return fail("state_conflict", "Este programa já está na lista com estas versões.", 409, { requestId });
  if (error) return fail("internal_error", "Não consegui salvar.", 500, { requestId });
  if (!data) return fail("not_found", "Programa não encontrado.", 404, { requestId });
  void audit({ action: "programas.atualizado", organizationId: auth.org.orgId, actorUserId: auth.user.id, resourceType: "programas", resourceId: id, requestId });
  return ok({ salvo: true }, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "programas" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("programas", auth.org.orgId, requestId);
  if (fechada) return fechada;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("not_found", "Programa não encontrado.", 404, { requestId });
  const { data, error } = await createAdminClient().from("programas").delete().eq("organization_id", auth.org.orgId).eq("id", id).select("id").maybeSingle();
  if (error) return fail("internal_error", "Não consegui excluir.", 500, { requestId });
  if (!data) return fail("not_found", "Programa não encontrado.", 404, { requestId });
  void audit({ action: "programas.excluido", organizationId: auth.org.orgId, actorUserId: auth.user.id, resourceType: "programas", resourceId: id, requestId });
  return ok({ excluido: true }, { requestId });
}
