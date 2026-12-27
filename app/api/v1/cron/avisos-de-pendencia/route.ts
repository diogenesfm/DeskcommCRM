/**
 * Cron dos avisos de pendência à equipe (docs/specs/avisos-de-pendencia.md).
 *
 * Roda de 5 em 5 minutos (docker/scheduler/entrypoint.sh) e só age na empresa
 * que ligou os avisos, dentro do horário comercial dela. Quem decide se há o
 * que avisar é `lib/avisos-equipe/pendencias.ts`; aqui só se percorrem as empresas.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { avisarPendencias, expurgarRegistroDosAvisos, type ConfigDosAvisos } from "@/lib/avisos-equipe/pendencias-rotina";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { ehOperante, STATUS_OPERANTE } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

interface Linha extends ConfigDosAvisos {
  organizations: { status: string; settings: unknown; timezone: string | null };
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("avisos_de_pendencia_config")
    .select(
      "organization_id, channel_session_id, sem_resposta, abertura, resumo_do_gestor, ligado_em, configurado_por, organizations:organization_id!inner(status, settings, timezone)",
    )
    .eq("ativo", true)
    .eq("organizations.status", STATUS_OPERANTE)
    .limit(200);
  if (error) return fail("internal_error", "Erro ao ler as configurações.", 500, { requestId });

  const agora = new Date();
  const resumo = { empresas: 0, enviados: 0, falhas: 0 };
  for (const linha of (data ?? []) as unknown as Linha[]) {
    if (!ehOperante(linha.organizations.status)) continue;
    resumo.empresas++;
    try {
      const r = await avisarPendencias(admin, linha, linha.organizations, env.NEXT_PUBLIC_APP_URL, agora);
      resumo.enviados += r.enviados;
      resumo.falhas += r.falhas;
    } catch (err) {
      resumo.falhas++;
      logger.error("[avisos-de-pendencia] rodada falhou", { org: linha.organization_id, erro: err instanceof Error ? err.message : String(err) });
    }
  }
  // Uma vez por dia, de madrugada.
  if (agora.getUTCHours() === 6 && agora.getUTCMinutes() < 5) await expurgarRegistroDosAvisos(admin, agora);
  return ok(resumo, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
