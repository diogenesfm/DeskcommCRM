/**
 * Cron do follow-up com sequência (docs/specs/followup-com-sequencia.md).
 *
 * De hora em hora (docker/scheduler/entrypoint.sh): cancela o que perdeu o
 * motivo (o cliente respondeu, comprou, agendou…) e, na empresa que ligou o
 * "preparar sozinho", escreve o follow-up de quem recebeu orçamento e está em
 * silêncio. Nada é enviado aqui: a mensagem espera uma pessoa clicar em Enviar.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";
import { COLUNAS_DA_CONFIG, configPadrao, type ConfigDoFollowup } from "@/lib/followup-de-anuncios/config";
import { encerrarFollowups, prepararSozinho } from "@/lib/followup-de-anuncios/sequencia-banco";
import { logger } from "@/lib/logger";
import { ehOperante, STATUS_OPERANTE, statusDaOrgEmbutida } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type ComStatus = { organizations: Parameters<typeof statusDaOrgEmbutida>[0] };

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  const admin = createAdminClient();
  const [ativas, configs] = await Promise.all([
    admin
      .from("followup_sequencias")
      .select("organization_id, organizations:organization_id!inner(status)")
      .eq("status", "ativa")
      .eq("organizations.status", STATUS_OPERANTE)
      .limit(1000),
    admin
      .from("followup_de_anuncios_config")
      .select(`${COLUNAS_DA_CONFIG}, organizations:organization_id!inner(status)`)
      .eq("preparar_sozinho", true)
      .eq("organizations.status", STATUS_OPERANTE)
      .limit(200),
  ]);
  if (ativas.error || configs.error) return fail("internal_error", "Erro ao ler os follow-ups.", 500, { requestId });

  const operante = (l: unknown) => ehOperante(statusDaOrgEmbutida((l as ComStatus).organizations));
  const sozinhos = new Map(
    (configs.data ?? []).filter(operante).map((l) => {
      const cfg = l as unknown as ConfigDoFollowup;
      return [cfg.organization_id, { ...configPadrao(cfg.organization_id), ...cfg }] as const;
    }),
  );
  const orgs = new Set([...(ativas.data ?? []).filter(operante).map((l) => l.organization_id as string), ...sozinhos.keys()]);

  const agora = new Date();
  const resumo = { empresas: orgs.size, encerrados: 0, preparados: 0, falhas: 0 };
  for (const org of orgs) {
    try {
      const encerrados = await encerrarFollowups(admin, org);
      const cfg = sozinhos.get(org);
      const r = cfg
        ? await prepararSozinho(admin, cfg, () => ({ pool: getSkillsPool(), llm: llmEdgeConfigFromEnv(env) }), agora)
        : { preparados: 0, falhas: 0 };
      resumo.encerrados += encerrados;
      resumo.preparados += r.preparados;
      resumo.falhas += r.falhas;
      // Audita só quando houve efeito.
      if (encerrados > 0 || r.preparados > 0) void audit({
        action: "followup.sequencias_rodada",
        organizationId: org,
        actorUserId: null,
        resourceType: "followup_sequencias",
        resourceId: null,
        requestId,
        metadata: { encerrados, preparados: r.preparados, falhas: r.falhas, origem: "cron" },
      });
    } catch (err) {
      resumo.falhas++;
      logger.error("[followup] rodada das sequências falhou", { org, erro: err instanceof Error ? err.message : String(err) });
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
