/**
 * AS CONVERSAS DIÁRIAS — gravadas no relógio de CADA organização.
 *
 * De quinze em quinze minutos, só para quem ligou a métrica: na hora marcada
 * (20h por padrão) grava hoje como parcial; depois da meia-noite fecha ontem; e
 * preenche o que faltar nos últimos 7 dias. A decisão é de `diasParaCalcular`,
 * e o dia já feito sai da lista, então repetir a rodada não refaz nada.
 *
 * Auditoria só quando gravou, com dias e quantidade, nunca dado de contato.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { calcularDia, lerLinhas, primeiroDia } from "@/lib/conversas-diarias/calculo";
import { diasParaCalcular, lerConfiguracao } from "@/lib/conversas-diarias/regras";
import { logger } from "@/lib/logger";
import { diaNoFuso } from "@/lib/operacao/regras";
import { ehOperante } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

export const dynamic = "force-dynamic";

const TETO_DE_ORGANIZACOES = 1000;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("id, status, timezone, settings")
    .contains("settings", { conversas_diarias: { ligada: true } })
    .order("id", { ascending: true })
    .limit(TETO_DE_ORGANIZACOES);
  if (error) {
    logger.error("[conversas-diarias] organizações não lidas", { error: error.message, requestId });
    return fail("internal_error", "Falha ao ler organizações.", 500, { requestId });
  }

  const agora = new Date();
  let gravados = 0;
  let falhas = 0;
  const orgs = ((data ?? []) as Array<{ id: string; status: string; timezone: string | null; settings: unknown }>).filter((o) =>
    ehOperante(o.status),
  );
  for (const org of orgs) {
    const ctx = { orgId: org.id, fuso: fusoUtilizavel(org.timezone), config: lerConfiguracao(org.settings) };
    if (!ctx.config.ligada) continue;
    const feitos: string[] = [];
    try {
      const hoje = diaNoFuso(agora, ctx.fuso);
      const desde = new Date(Date.parse(`${hoje}T00:00:00Z`) - 8 * 86_400_000).toISOString().slice(0, 10);
      const gravadas = new Map((await lerLinhas(admin, org.id, desde, hoje)).map((l) => [l.dia, l]));
      const dias = diasParaCalcular({
        agora,
        fuso: ctx.fuso,
        hora: ctx.config.hora,
        primeiroDia: await primeiroDia(admin, ctx),
        gravadas,
      });
      for (const dia of dias) if (await calcularDia(admin, ctx, dia, agora)) feitos.push(dia);
    } catch (err) {
      // Uma organização com defeito não derruba a contagem das outras.
      falhas += 1;
      logger.error("[conversas-diarias] contagem falhou", {
        organization_id: org.id,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
    if (feitos.length) {
      gravados += feitos.length;
      void audit({
        action: "conversas_diarias.calculadas",
        organizationId: org.id,
        actorUserId: null,
        bypassedRls: true,
        resourceType: "conversas_diarias",
        requestId,
        metadata: { dias: feitos, origem: "cron" },
      });
    }
  }
  return ok({ organizacoes: orgs.length, gravados, falhas }, { requestId });
}

export const GET = handle;
export const POST = handle;
