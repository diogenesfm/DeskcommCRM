/** PATCH e DELETE /api/v1/renovacoes/{id} : muda a situação e corrige uma venda; excluir é só do administrador. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { normalizePhoneBR } from "@/lib/channels/phone-variants";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { SITUACOES } from "@/lib/renovacoes/lista";
import { lerData, semChave } from "@/lib/renovacoes/planilha";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpo = z
  .object({
    situacao: z.enum(SITUACOES),
    vence_em: z.string().refine((s) => lerData(s) === s),
    telefone: z.string().max(40).nullable(),
    observacao: z.string().trim().max(1000).transform((s) => semChave(s).slice(0, 1000)).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0);
type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "renovacoes" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("renovacoes", auth.org.orgId, requestId);
  if (fechada) return fechada;
  const { id } = await ctx.params;
  const lido = corpo.safeParse(await req.json().catch(() => null));
  if (!z.uuid().safeParse(id).success) return fail("not_found", "Venda não encontrada.", 404, { requestId });
  if (!lido.success) return fail("validation_failed", "Confira os campos.", 422, { requestId });
  const telefone = lido.data.telefone ? normalizePhoneBR(lido.data.telefone) : null;
  if (lido.data.telefone && !telefone) return fail("validation_failed", "Telefone inválido. Use DDD e número.", 422, { requestId });

  const { data, error } = await createAdminClient()
    .from("renovacoes")
    .update({
      ...lido.data,
      ...(lido.data.telefone !== undefined ? { telefone } : {}),
      // Quem corrige o vencimento conferiu o prazo.
      ...(lido.data.vence_em ? { prazo_estimado: false } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .neq("nome", "[redigido]")
    .select("id")
    .maybeSingle();
  if (error?.code === "23514") return fail("validation_failed", "O vencimento não pode ser antes da compra.", 422, { requestId });
  if (error) return fail("internal_error", "Não consegui salvar.", 500, { requestId });
  if (!data) return fail("not_found", "Venda não encontrada.", 404, { requestId });
  void audit({
    action: "renovacoes.atualizada",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    resourceType: "renovacoes",
    resourceId: id,
    requestId,
    metadata: { campos: Object.keys(lido.data), situacao: lido.data.situacao ?? null },
  });
  return ok({ salvo: true }, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "renovacoes" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("renovacoes", auth.org.orgId, requestId);
  if (fechada) return fechada;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("not_found", "Venda não encontrada.", 404, { requestId });
  const { data, error } = await createAdminClient().from("renovacoes").delete().eq("organization_id", auth.org.orgId).eq("id", id).select("id").maybeSingle();
  if (error) return fail("internal_error", "Não consegui excluir.", 500, { requestId });
  if (!data) return fail("not_found", "Venda não encontrada.", 404, { requestId });
  void audit({ action: "renovacoes.excluida", organizationId: auth.org.orgId, actorUserId: auth.user.id, resourceType: "renovacoes", resourceId: id, requestId });
  return ok({ excluida: true }, { requestId });
}
