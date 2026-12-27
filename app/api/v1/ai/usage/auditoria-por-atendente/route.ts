/**
 * GET /api/v1/ai/usage/auditoria-por-atendente — tokens e custo da auditoria do
 * atendimento por pessoa auditada, no período da tela Uso de IA.
 *
 * Gerente ou acima, só por sessão. Nenhum texto de conversa sai por aqui. A regra
 * que liga a chamada à pessoa está em `lib/followup-de-anuncios/gasto-por-atendente.ts`.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { endOfUtcDay, filtrosDeUsoSchema, resolveRange } from "@/lib/ai/usage/periodo";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  FOLGA_MS,
  gastoPorAtendente,
  type AuditoriaDoGasto,
  type ChamadaDaAuditoria,
} from "@/lib/followup-de-anuncios/gasto-por-atendente";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { lerPaginado } from "@/lib/supabase/pagina";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

/** 90 dias de auditoria semanal ficam muito abaixo disto; passar daqui é erro, nunca soma parcial. */
const PAGINAS = 20;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "ai_usage" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const filtros = filtrosDeUsoSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (!filtros.success) {
    return fail("validation_failed", t("Filtros inválidos."), 422, { requestId, details: filtros.error.flatten() });
  }
  const periodo = resolveRange(filtros.data);
  const desde = periodo.from.toISOString();
  const ate = endOfUtcDay(periodo.to);
  const orgId = authz.org.orgId;
  const admin = createAdminClient();

  const [chamadas, auditorias] = await Promise.all([
    lerPaginado<ChamadaDaAuditoria>(
      (inicio, fim, contar) =>
        admin
          .from("llm_calls")
          .select("contact_id, created_at, input_tokens, output_tokens, cost_cents", contar ? { count: "exact" } : {})
          .eq("organization_id", orgId)
          .eq("purpose", "auditoria_de_atendimento")
          .eq("status", "ok")
          .gte("created_at", desde)
          .lte("created_at", ate.toISOString())
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(inicio, fim),
      PAGINAS,
    ),
    lerPaginado<AuditoriaDoGasto>(
      (inicio, fim, contar) =>
        admin
          .from("auditorias_de_atendimento")
          .select("contact_id, created_at, atendente_user_id, autor", contar ? { count: "exact" } : {})
          .eq("organization_id", orgId)
          .gte("created_at", desde)
          // A chamada do último minuto do período tem a auditoria logo depois dele.
          .lte("created_at", new Date(ate.getTime() + FOLGA_MS).toISOString())
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(inicio, fim),
      PAGINAS,
    ),
  ]);
  const erro = chamadas.erro ?? auditorias.erro ?? (chamadas.truncado || auditorias.truncado ? "leitura incompleta" : null);
  if (erro) {
    logger.warn("ai_usage.auditoria_por_atendente_falhou", { requestId, error: erro });
    return fail("internal_error", t("Erro ao agregar o uso de IA."), 500, { requestId });
  }

  const linhas = gastoPorAtendente(chamadas.linhas, auditorias.linhas);
  const nomes = await nomesDosAtendentesCom(admin, orgId, linhas.map((l) => l.user_id));
  return ok(
    linhas.map((l) => ({ ...l, nome: l.user_id ? (nomes.get(l.user_id) ?? null) : null })),
    { requestId },
  );
}
