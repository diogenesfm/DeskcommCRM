/**
 * GET /api/v1/ai/usage/por-tipo — o gasto do período por tipo de uso, provedor e
 * modelo (auditoria, leitura de imagem, transcrição…), com tokens e custo.
 *
 * Mesmos filtros e mesmo portão de `/api/v1/ai/usage`; a soma é feita no banco.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { gastoPorTipoSchema } from "@/lib/ai/usage/por-tipo";
import { endOfUtcDay, filtrosDeUsoSchema, resolveRange } from "@/lib/ai/usage/periodo";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_usage",
    role: "manager",
    scope: "config:read",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;
  const teto = await tetoDeEscritaDoToken(authz, "ai_usage", requestId);
  if (teto) return teto;
  const t = (texto: string) => traduzir(texto, authz.idioma ?? IDIOMA_PADRAO);

  const filtros = filtrosDeUsoSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (!filtros.success) {
    return fail("validation_failed", t("Filtros inválidos."), 422, { requestId, details: filtros.error.flatten() });
  }
  const periodo = resolveRange(filtros.data);

  const { data, error } = await authz.supabase.rpc("fn_gasto_de_ia_por_tipo", {
    p_org: authz.organizationId,
    p_desde: periodo.from.toISOString(),
    p_ate: endOfUtcDay(periodo.to).toISOString(),
    p_agent_id: filtros.data.agent_id,
    p_purpose: filtros.data.invocation_kind,
  });
  const linhas = error ? null : gastoPorTipoSchema.safeParse(data);
  if (!linhas?.success) {
    logger.warn("ai_usage.por_tipo_falhou", { requestId, error: error?.message ?? "formato inesperado" });
    return fail("internal_error", t("Erro ao agregar o uso de IA."), 500, { requestId });
  }
  return ok(linhas.data, { requestId });
}
