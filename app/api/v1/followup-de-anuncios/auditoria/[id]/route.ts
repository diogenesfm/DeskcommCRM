/**
 * PATCH /api/v1/followup-de-anuncios/auditoria/{id} — o gestor revisa a nota
 * final de um atendimento (0 a 100), com motivo obrigatório; `nota: null`
 * desfaz a revisão. A nota da IA e os critérios ficam como estavam.
 * Gestor e admin; a auditoria precisa ser da organização da sessão.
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

const corpoSchema = z.union([
  z.object({ nota: z.number().int().min(0).max(100), motivo: z.string().trim().min(1).max(500) }),
  z.object({ nota: z.null() }),
]);

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "Auditoria inválida.", 422, { requestId });
  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Informe a nota de 0 a 100 e o motivo da revisão.", 422, { requestId });

  const revisao =
    parsed.data.nota === null
      ? { nota_revisada: null, motivo_da_revisao: null, revisada_por: null, revisada_em: null }
      : {
          nota_revisada: parsed.data.nota,
          motivo_da_revisao: parsed.data.motivo,
          revisada_por: auth.user.id,
          revisada_em: new Date().toISOString(),
        };
  const { data, error } = await createAdminClient()
    .from("auditorias_de_atendimento")
    .update(revisao)
    .eq("id", id)
    .eq("organization_id", auth.org.orgId)
    .select("id, nota, nota_final");
  if (error) return fail("internal_error", "Não consegui salvar a revisão.", 500, { requestId });
  if (!data?.length) return fail("not_found", "Auditoria não encontrada.", 404, { requestId });
  const linha = data[0] as { nota: number; nota_final: number | null };

  void audit({
    action: "followup.auditoria_revisada",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    resourceType: "auditorias_de_atendimento",
    resourceId: id,
    requestId,
    metadata: { nota_da_ia: linha.nota_final ?? linha.nota * 10, nota_revisada: parsed.data.nota },
  });
  return ok({ id, nota_revisada: parsed.data.nota }, { requestId });
}
