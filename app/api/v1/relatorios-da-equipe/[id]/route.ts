/**
 * PATCH /api/v1/relatorios-da-equipe/:id — o dono confere ou corrige um relatório.
 *
 * Aceita os contadores (`c`), as observações e a marca de conferido. Corrigido
 * passa a `corrigido` e não é mais sobrescrito pela leitura automática de uma
 * mensagem já lida (a checagem pula a mensagem que já tem relatório).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { ok, fail } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const valor = z.union([z.number(), z.boolean(), z.string().max(500), z.null()]);
const correcaoSchema = z
  .object({
    c: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/), valor).optional(),
    obs: z.string().max(4000).nullable().optional(),
    conferido: z.literal(true).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "nada_para_alterar");

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "relatorios_da_equipe" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("not_found", "Relatório não encontrado.", 404, { requestId });
  const parsed = correcaoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Confira os valores.", 422, { requestId });

  const mudanca: Record<string, unknown> = { situacao: "corrigido", aviso: null, updated_at: new Date().toISOString() };
  if (parsed.data.c) {
    mudanca.c = parsed.data.c;
    mudanca.ausente = false;
    mudanca.nota = null;
  }
  if (parsed.data.obs !== undefined) mudanca.obs = parsed.data.obs;

  const { data, error } = await createAdminClient()
    .from("relatorios_da_equipe")
    .update(mudanca)
    .eq("id", id)
    .eq("organization_id", auth.org.orgId)
    .select("id, situacao")
    .maybeSingle();
  if (error) return fail("internal_error", "Não consegui salvar a correção.", 500, { requestId });
  if (!data) return fail("not_found", "Relatório não encontrado.", 404, { requestId });
  return ok(data, { requestId });
}
