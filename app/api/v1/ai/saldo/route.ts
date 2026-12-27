/**
 * O saldo estimado de cada provedor de IA (tela Uso de IA).
 *
 *   GET  — saldo, gasto e dias restantes por provedor com chave ativa. Gerente+.
 *   POST — informa ou corrige o saldo (`saldo`) ou soma uma recarga (`recarga`). Admin.
 *
 * Só acréscimo: um registro errado se conserta com uma correção, nunca apagando.
 * A organização vem da sessão ou do token, nunca do corpo.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import {
  calcularSaldo,
  emDolar,
  linhaDeSaldoSchema,
  provedorTemSaldo,
  registroDeSaldoSchema,
} from "@/lib/ai/saldo/calculo";
import { saldosLidosNoProvedor } from "@/lib/ai/saldo/leitura-no-provedor";
import { avisosDeSaldoDaIa } from "@/lib/ai/saude-do-saldo";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { chaveDaRequisicao, comIdempotencia } from "@/lib/api/idempotency";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const ENDPOINT = "/api/v1/ai/saldo";

/** Quem já recusou por falta de crédito. É complemento: sem ele, a conta continua valendo. */
async function provedoresSemCredito(orgId: string, requestId: string): Promise<Set<string>> {
  try {
    return new Set((await avisosDeSaldoDaIa(getRequestPool(), orgId)).map((a) => a.provider));
  } catch (err) {
    logger.warn("ai_saldo.avisos_falharam", { requestId, error: err instanceof Error ? err.message : String(err) });
    return new Set();
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_balance",
    role: "manager",
    scope: "config:read",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;
  const teto = await tetoDeEscritaDoToken(authz, "ai_balance", requestId);
  if (teto) return teto;

  const [{ data, error }, semCredito, lidos] = await Promise.all([
    authz.supabase.rpc("fn_saldo_dos_provedores", { p_org: authz.organizationId }),
    provedoresSemCredito(authz.organizationId, requestId),
    saldosLidosNoProvedor(authz.organizationId),
  ]);
  const linhas = error ? null : linhaDeSaldoSchema.array().safeParse(data);
  if (!linhas?.success) {
    logger.warn("ai_saldo.leitura_falhou", { requestId, error: error?.message ?? "formato inesperado" });
    return fail(
      "internal_error",
      traduzir("Não consegui ler o saldo dos provedores.", authz.idioma ?? IDIOMA_PADRAO),
      500,
      { requestId },
    );
  }
  const agora = new Date();
  return ok(
    linhas.data
      .filter((l) => provedorTemSaldo(l.provider))
      .map((l) => calcularSaldo(l, semCredito.has(l.provider), agora, lidos.get(l.provider) ?? null)),
    { requestId },
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_balance",
    role: "admin",
    scope: "config:write",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;
  const teto = await tetoDeEscritaDoToken(authz, "ai_balance", requestId);
  if (teto) return teto;
  const t = (texto: string) => traduzir(texto, authz.idioma ?? IDIOMA_PADRAO);

  const bruto: unknown = await req.json().catch(() => null);
  const parsed = registroDeSaldoSchema.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_failed", t("Confira o valor e a cotação."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const registro = parsed.data;
  const orgId = authz.organizationId;
  const autor = authz.actor.type === "user" ? authz.actor.id : null;
  const admin = createAdminClient();

  const { data: chaves, error: erroDaChave } = await admin
    .from("ai_provider_credentials")
    .select("id")
    .eq("organization_id", orgId)
    .eq("provider", registro.provider)
    .eq("is_active", true)
    .limit(1);
  if (erroDaChave) return fail("internal_error", t("Não consegui gravar o saldo."), 500, { requestId });
  if (!chaves?.length) {
    return fail("unprocessable_entity", t("Esta empresa não tem chave ativa deste provedor."), 422, { requestId });
  }

  if (registro.tipo === "recarga") {
    const { data: anterior, error } = await admin
      .from("saldos_de_provedor_de_ia")
      .select("id")
      .eq("organization_id", orgId)
      .eq("provider", registro.provider)
      .eq("tipo", "saldo")
      .limit(1);
    if (error) return fail("internal_error", t("Não consegui gravar o saldo."), 500, { requestId });
    if (!anterior?.length) {
      return fail("unprocessable_entity", t("Informe primeiro o saldo atual deste provedor."), 422, { requestId });
    }
  }

  const valorEmDolar = emDolar(registro);
  const gravar = async (): Promise<{ id: string }> => {
    const { data, error } = await admin
      .from("saldos_de_provedor_de_ia")
      .insert({
        organization_id: orgId,
        provider: registro.provider,
        tipo: registro.tipo,
        valor_cents: valorEmDolar,
        currency: registro.currency,
        valor_informado_cents: registro.valor_cents,
        cotacao: registro.cotacao ?? null,
        criado_por: autor,
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(error?.message ?? "sem linha gravada");
    await audit({
      action: registro.tipo === "saldo" ? "ai.provider_balance_set" : "ai.provider_topup_recorded",
      actorUserId: autor,
      actorApiTokenId: authz.apiTokenId ?? null,
      organizationId: orgId,
      resourceType: "saldos_de_provedor_de_ia",
      resourceId: data.id,
      requestId,
      metadata: {
        provider: registro.provider,
        valor_cents: valorEmDolar,
        currency: registro.currency,
        valor_informado_cents: registro.valor_cents,
        cotacao: registro.cotacao ?? null,
      },
    });
    return { id: data.id };
  };

  try {
    // Clique repetido ou retentativa de rede não pode somar a recarga duas vezes.
    const chave = chaveDaRequisicao(req);
    if (!chave) return ok(await gravar(), { requestId, status: 201 });
    const desfecho = await comIdempotencia({
      db: admin,
      organizationId: orgId,
      endpoint: ENDPOINT,
      chave,
      corpo: registro,
      executar: async () => ({ resposta: await gravar(), status: 201 }),
    });
    if (desfecho.tipo === "conflito") {
      return fail("idempotency_conflict", t("Esta chave de idempotência já foi usada com outro conteúdo."), 409, { requestId });
    }
    if (desfecho.tipo === "em_curso") {
      return fail("idempotency_in_progress", t("A mesma requisição ainda está em curso. Tente de novo em instantes."), 409, { requestId });
    }
    return ok(desfecho.resposta, { requestId, status: 201 });
  } catch (err) {
    logger.error("ai_saldo.gravacao_falhou", {
      organization_id: orgId,
      request_id: requestId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", t("Não consegui gravar o saldo."), 500, { requestId });
  }
}
