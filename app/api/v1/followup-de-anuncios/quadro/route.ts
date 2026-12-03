/**
 * GET /api/v1/followup-de-anuncios/quadro?canal=&de=&ate= — os contatos que
 * chegaram no período, por situação (docs/specs/followup-de-anuncios.md, seção 1).
 * Gestor e admin; sem datas, os últimos 30 dias.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { carregarQuadro } from "@/lib/followup-de-anuncios/carregar";
import { lerConfig } from "@/lib/followup-de-anuncios/config";
import { intervalo, lerConsulta } from "@/lib/followup-de-anuncios/consulta";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const consulta = lerConsulta(req.url);
  if (!consulta.success) return fail("validation_failed", "Filtro inválido.", 422, { requestId });
  try {
    const admin = createAdminClient();
    const cfg = await lerConfig(admin, auth.org.orgId);
    const periodo = intervalo(consulta.data.de, consulta.data.ate, cfg.tz, 30);
    if (!periodo) return fail("validation_failed", "Escolha um período de até um ano, com o início antes do fim.", 422, { requestId });
    return ok(await carregarQuadro(admin, cfg, consulta.data.canal, periodo.de, periodo.ate), { requestId });
  } catch (err) {
    logger.error("[followup] quadro falhou", { requestId, erro: err instanceof Error ? err.message : String(err) });
    return fail("internal_error", "Não foi possível montar o quadro agora.", 500, { requestId });
  }
}
