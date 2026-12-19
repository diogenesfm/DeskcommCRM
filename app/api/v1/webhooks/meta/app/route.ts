/**
 * GET|POST /api/v1/webhooks/meta/app — o endereço FIXO do aplicativo da Meta.
 *
 * Existe por dois motivos (docs/specs/coexistencia-sincronizacao.md):
 *
 * 1. O endereço do canal (`/webhooks/meta/<token>`) só nasce com a conexão, e a
 *    Meta só deixa assinar os campos (entre eles `history`, que só vem uma vez)
 *    com um endereço já verificado. Este pode ser cadastrado antes.
 * 2. `account_update` e `message_template_status_update` não aceitam endereço por
 *    número: vêm sempre para o do aplicativo.
 *
 * Sem token no caminho, o canal é achado pela conta (WABA) de cada evento, só
 * depois da assinatura conferida. Conta que ninguém conectou aqui: 200, sem
 * gravar nada.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { appDaMeta } from "@/lib/channels/meta/app";
import { lerEnvelopeMeta } from "@/lib/channels/meta/envelope";
import { processarEntregaMeta } from "@/lib/channels/meta/processar-entrega";
import { metaSessoesPorWaba, type MetaWebhookSession } from "@/lib/channels/meta/session";
import { parseMetaWebhook, verificationChallenge, verifyMetaSignature } from "@/lib/channels/meta/webhook";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const { verifyToken } = await appDaMeta();
  const challenge = verificationChallenge(req.nextUrl.searchParams, verifyToken ?? "");
  if (challenge === null) return fail("forbidden", "invalid_verify_token", 403, { requestId: randomUUID() });
  // Texto puro, sem wrapper: é o que a Meta compara.
  return comIdDaRequisicao(
    new NextResponse(challenge, { status: 200, headers: { "content-type": "text/plain" } }),
    req,
  );
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  const rawBody = await req.text();
  const { appSecret } = await appDaMeta();
  if (!verifyMetaSignature(rawBody, req.headers.get("x-hub-signature-256"), appSecret ?? "")) {
    return fail("unauthorized", "invalid_signature", 401, { requestId });
  }

  const leitura = lerEnvelopeMeta(rawBody);
  if (!leitura.ok) {
    if (leitura.motivo === "json_invalido") return fail("invalid_request", "invalid_json", 400, { requestId });
    // Sem canal não há organização para arquivar: fica o log. 200, porque o mesmo
    // corpo reenviado não melhora.
    logger.error("[meta.webhook] payload fora do contrato no endereço do app", {
      request_id: requestId,
      campos: leitura.campos,
    });
    return comIdDaRequisicao(NextResponse.json({ received: 0, accepted: false, outcomes: [] }), requestId);
  }

  const eventos = parseMetaWebhook(leitura.envelope);
  let sessoes: MetaWebhookSession[];
  try {
    sessoes = await metaSessoesPorWaba(eventos.map((e) => e.wabaId));
  } catch (err) {
    logger.error("[meta.webhook] não consegui achar os canais da entrega", {
      request_id: requestId,
      detail: err instanceof Error ? err.message : "desconhecido",
    });
    return fail("internal_error", "sessions_unavailable", 503, { requestId });
  }

  const admin = createAdminClient();
  const outcomes: string[] = [];
  let guardado = true;
  for (const sessao of sessoes) {
    // Só os eventos da conta DESTE canal: aqui a conta é o único vínculo.
    const dela = eventos.filter((e) => e.wabaId !== "" && e.wabaId === sessao.wabaId);
    const r = await processarEntregaMeta(admin, sessao, dela, requestId);
    outcomes.push(...r.desfechos);
    guardado &&= r.guardado;
  }
  if (!guardado) return fail("internal_error", "delivery_not_stored", 503, { requestId });
  return comIdDaRequisicao(NextResponse.json({ received: eventos.length, outcomes }), requestId);
}
