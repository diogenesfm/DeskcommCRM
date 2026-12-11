/**
 * Cron da auditoria semanal do atendimento (docs/specs/followup-de-anuncios.md, seção 3).
 *
 * Roda de hora em hora (docker/scheduler/entrypoint.sh) e só age na organização
 * com a auditoria ligada, no dia da semana escolhido, das 7h em diante no fuso
 * dela, e que ainda não foi auditada hoje. Sem auditoria ligada, lê uma tabela
 * vazia e sai.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { ehOperante, STATUS_OPERANTE, statusDaOrgEmbutida } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import { horaDeAuditar, rodarAuditoria } from "@/lib/followup-de-anuncios/auditoria";
import { COLUNAS_DA_CONFIG, type ConfigDoFollowup } from "@/lib/followup-de-anuncios/config";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("followup_de_anuncios_config")
    .select(`${COLUNAS_DA_CONFIG}, organizations:organization_id!inner(status)`)
    .eq("auditoria_ativa", true)
    .eq("organizations.status", STATUS_OPERANTE)
    .limit(200);
  if (error) return fail("internal_error", "Erro ao ler as configurações.", 500, { requestId });

  const agora = new Date();
  const resumo = { auditadas: 0, organizacoes: 0, falhas: 0 };
  for (const linha of data ?? []) {
    if (!ehOperante(statusDaOrgEmbutida((linha as unknown as { organizations: Parameters<typeof statusDaOrgEmbutida>[0] }).organizations))) continue;
    const cfg = linha as unknown as ConfigDoFollowup;
    if (!horaDeAuditar(cfg, agora)) continue;
    try {
      const r = await rodarAuditoria(admin, cfg, { pool: getSkillsPool(), llm: llmEdgeConfigFromEnv(env) }, agora);
      resumo.organizacoes++;
      resumo.auditadas += r.auditadas;
      // Audita só quando houve efeito: nota gravada ou sugestão escrita.
      if (r.auditadas > 0 || r.sugestoes > 0) void audit({
        action: "followup.auditoria_rodada",
        organizationId: cfg.organization_id,
        actorUserId: null,
        resourceType: "followup_de_anuncios_config",
        resourceId: cfg.organization_id,
        requestId,
        metadata: { semana: r.semana, auditadas: r.auditadas, falhas: r.falhas, sugestoes: r.sugestoes, origem: "cron" },
      });
    } catch (err) {
      resumo.falhas++;
      logger.error("[followup] auditoria semanal falhou", { org: cfg.organization_id, erro: err instanceof Error ? err.message : String(err) });
    }
  }
  return ok(resumo, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
