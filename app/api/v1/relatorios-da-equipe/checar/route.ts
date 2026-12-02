/**
 * POST /api/v1/relatorios-da-equipe/checar — "Checar agora": roda a checagem
 * desta empresa na hora, sem esperar o horário (mesmo código do cron).
 */
import { randomUUID } from "node:crypto";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { ok, fail } from "@/lib/api/wrappers";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { createAdminClient } from "@/lib/supabase/admin";
import { checarRelatorios, type ConfigDosRelatorios } from "@/lib/avisos-equipe/checagem";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "relatorios_da_equipe" });
  if (!auth.ok) return auth.response;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("relatorios_da_equipe_config")
    .select("organization_id, ativo, grupos, horario, dias, tz, telefone_do_resumo, configurado_por, ultima_checagem")
    .eq("organization_id", auth.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "Erro ao ler a configuração.", 500, { requestId });
  if (!data) return fail("validation_failed", "Salve a configuração dos relatórios antes de checar.", 422, { requestId });
  try {
    const r = await checarRelatorios(admin, data as ConfigDosRelatorios, { pool: getSkillsPool(), llm: llmEdgeConfigFromEnv(env) });
    return ok(r, { requestId });
  } catch (err) {
    logger.error("[relatorios-da-equipe] checar agora falhou", { requestId, erro: err instanceof Error ? err.message : String(err) });
    return fail("internal_error", "A checagem falhou. Tente de novo em instantes.", 500, { requestId });
  }
}
