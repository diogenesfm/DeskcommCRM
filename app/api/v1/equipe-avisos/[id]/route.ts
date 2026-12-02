/**
 * PATCH  /api/v1/equipe-avisos/:id — altera nome, telefone, empresa, função, apelido ou ativo.
 * DELETE /api/v1/equipe-avisos/:id — remove do cadastro.
 *
 * Remover ARQUIVA (`arquivado_em`): avisos e relatórios antigos continuam com o
 * nome certo, e o telefone fica livre para um cadastro novo. Avisos ainda
 * agendados para a pessoa não são tocados aqui; quem cancela é a tela de avisos.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { campoRepetido, COLUNAS_DA_EQUIPE, membroDaEquipePatchSchema } from "@/lib/avisos-equipe/equipe";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "equipe_avisos" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("not_found", "Pessoa não encontrada.", 404, { requestId });

  const parsed = membroDaEquipePatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Confira os dados da pessoa.", 422, {
      requestId,
      details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  const mudanca: Record<string, unknown> = { ...parsed.data, updated_at: new Date().toISOString() };
  // O contato ligado era do telefone antigo: o próximo aviso liga de novo.
  if (parsed.data.telefone) mudanca.contact_id = null;

  const { data, error } = await createAdminClient()
    .from("equipe_avisos")
    .update(mudanca)
    .eq("id", id)
    .eq("organization_id", auth.org.orgId)
    .is("arquivado_em", null)
    .select(COLUNAS_DA_EQUIPE)
    .maybeSingle();
  if (error) {
    const campo = campoRepetido(error.message);
    if (campo) {
      return fail("conflict", campo === "telefone" ? "Este telefone já está na equipe." : "Este apelido já está em uso.", 409, {
        requestId,
        details: { campo },
      });
    }
    return fail("internal_error", "Não consegui alterar a pessoa.", 500, { requestId });
  }
  if (!data) return fail("not_found", "Pessoa não encontrada.", 404, { requestId });

  void audit({
    action: "equipe_avisos.updated",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    resourceType: "equipe_avisos",
    resourceId: id,
    requestId,
    metadata: { campos: Object.keys(parsed.data) },
  });
  return ok(data, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "equipe_avisos" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("not_found", "Pessoa não encontrada.", 404, { requestId });

  const agora = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from("equipe_avisos")
    .update({ arquivado_em: agora, ativo: false, updated_at: agora })
    .eq("id", id)
    .eq("organization_id", auth.org.orgId)
    .is("arquivado_em", null)
    .select("id")
    .maybeSingle();
  if (error) return fail("internal_error", "Não consegui remover a pessoa.", 500, { requestId });
  if (!data) return fail("not_found", "Pessoa não encontrada.", 404, { requestId });

  void audit({
    action: "equipe_avisos.archived",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    resourceType: "equipe_avisos",
    resourceId: id,
    requestId,
  });
  return ok({ id }, { requestId });
}
