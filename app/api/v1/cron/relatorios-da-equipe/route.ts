/**
 * Cron da checagem dos relatórios do dia (docs/specs/avisos-e-relatorios-da-equipe.md, seção 4.1).
 *
 * Roda de 5 em 5 minutos (docker/scheduler/entrypoint.sh) e só age na
 * organização cujo horário já passou no fuso dela, num dia escolhido, e que
 * ainda não foi checada hoje. Assim o horário (20:30 por padrão) e os dias
 * mudam pela tela, sem mexer no crontab.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { fail, ok } from "@/lib/api/wrappers";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { ehOperante, STATUS_OPERANTE, statusDaOrgEmbutida } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import { checarRelatorios, horaDeChecar } from "@/lib/avisos-equipe/checagem";
import { lembrarRelatorios, type ConfigDoLembrete } from "@/lib/avisos-equipe/lembrete-do-relatorio";
import { horaDeLembrar } from "@/lib/avisos-equipe/pendencias";
import { dataLocal, horaEDiaLocal } from "@/lib/avisos-equipe/relatorio-do-dia";

export const dynamic = "force-dynamic";

const COLUNAS = "organization_id, ativo, grupos, horario, dias, tz, telefone_do_resumo, configurado_por, ultima_checagem, lembrete_horario, ultimo_lembrete";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("relatorios_da_equipe_config")
    .select(`${COLUNAS}, organizations:organization_id!inner(status)`)
    .eq("ativo", true)
    .eq("organizations.status", STATUS_OPERANTE)
    .limit(200);
  if (error) return fail("internal_error", "Erro ao ler as configurações.", 500, { requestId });

  const agora = new Date();
  const resumo = { checadas: 0, lembrados: 0, falhas: 0 };
  for (const linha of data ?? []) {
    if (!ehOperante(statusDaOrgEmbutida((linha as unknown as { organizations: Parameters<typeof statusDaOrgEmbutida>[0] }).organizations))) continue;
    const cfg = linha as unknown as ConfigDoLembrete;
    if (horaDeLembrar(cfg, { dia: dataLocal(agora, cfg.tz), ...horaEDiaLocal(agora, cfg.tz) })) {
      try {
        const r = await lembrarRelatorios(admin, cfg, agora);
        resumo.lembrados += r.lembrados;
        resumo.falhas += r.falhas;
      } catch (err) {
        resumo.falhas++;
        logger.error("[relatorios-da-equipe] lembrete falhou", { org: cfg.organization_id, erro: err instanceof Error ? err.message : String(err) });
      }
      continue;
    }
    if (!horaDeChecar(cfg, agora)) continue;
    try {
      await checarRelatorios(admin, cfg, { pool: getSkillsPool(), llm: llmEdgeConfigFromEnv(env) }, agora);
      resumo.checadas++;
    } catch (err) {
      resumo.falhas++;
      logger.error("[relatorios-da-equipe] checagem falhou", { org: cfg.organization_id, erro: err instanceof Error ? err.message : String(err) });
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
