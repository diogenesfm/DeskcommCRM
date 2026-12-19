/**
 * GET|POST /api/v1/webhooks/meta/[token] — webhook da WhatsApp Cloud API.
 *
 * `GET` é o handshake de verificação: a Meta só começa a entregar eventos depois
 * que o endpoint devolve `hub.challenge` **em texto puro**. Envelopar em
 * `{data:...}` (o wrapper padrão da nossa API) faz a verificação falhar com uma
 * mensagem inútil no dashboard — por isso esta é a única rota do repo que
 * responde texto cru, e está aqui escrito o motivo.
 *
 * `POST` verifica HMAC **SHA-256** com o App Secret, e só então age. O outro canal
 * do repo usa SHA-512 com segredo por sessão — não reaproveite a verificação dele;
 * o detalhe está em `lib/channels/meta/webhook.ts`.
 *
 * Por que ainda existe token no path se o App Secret é global: o segredo é do APP,
 * e um app serve N WABAs de N organizações. O token amarra o payload a UMA org
 * antes de qualquer escrita — sem ele, quem conhecesse o App Secret escreveria em
 * qualquer tenant.
 *
 * ─── De onde vêm as duas credenciais (issue #850, migration 0257) ─────────────
 *
 * Do BANCO (`platform_meta_app`), não do ambiente: as duas são da INSTALAÇÃO
 * inteira, não da organização — é isto que faz o 2º número conectar sem ninguém
 * voltar na VPS para editar `.env` e reiniciar. O `.env` continua sendo o PISO
 * (rollback, e clone que ainda não aplicou a migration) e as duas fontes NÃO se
 * misturam: segredo de um lado com verify token do outro é um app que não existe,
 * e a falha é um 401 calado que ninguém liga a configuração. A precedência, o TTL
 * e esse motivo estão escritos em `lib/channels/meta/app.ts`.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { appDaMeta } from "@/lib/channels/meta/app";
import { lerEnvelopeMeta } from "@/lib/channels/meta/envelope";
import {
  MOTIVO_DO_CONTRATO_VIOLADO,
  registrarRecusaDoWebhookMeta,
} from "@/lib/channels/meta/recusa-do-webhook";
import { processarEntregaMeta } from "@/lib/channels/meta/processar-entrega";
import { parseMetaWebhook, verificationChallenge, verifyMetaSignature } from "@/lib/channels/meta/webhook";
import { metaSessionByWebhookToken } from "@/lib/channels/meta/session";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteCtx {
  params: Promise<{ token: string }>;
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<NextResponse> {
  const { token } = await ctx.params;
  const session = await metaSessionByWebhookToken(token);
  if (!session) return comIdDaRequisicao(new NextResponse("not found", { status: 404 }), req);

  // Do BANCO (platform_meta_app, migration 0257), com o `.env` como piso: é a
  // credencial da INSTALAÇÃO inteira, não da organização — e um clone que ainda
  // não aplicou a migration continua verificado pelo ambiente. Não lança nunca;
  // a precedência e o porquê estão em `lib/channels/meta/app.ts`.
  const { verifyToken } = await appDaMeta();
  const challenge = verificationChallenge(req.nextUrl.searchParams, verifyToken ?? "");
  if (challenge === null) return comIdDaRequisicao(new NextResponse("forbidden", { status: 403 }), req);

  // Texto puro, sem wrapper — ver o cabeçalho.
  return comIdDaRequisicao(new NextResponse(challenge, {
    status: 200,
    headers: { "content-type": "text/plain" },
  }), req);
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<NextResponse> {
  const requestId = randomUUID();
  const { token } = await ctx.params;

  const session = await metaSessionByWebhookToken(token);
  if (!session) return fail("not_found", "unknown webhook token", 404, { requestId });

  const rawBody = await req.text();
  // Do mesmo lugar que o handshake: BANCO primeiro, `.env` como piso (0257). Sem
  // segredo nenhum configurado a verificação devolve `false` e a entrega morre em
  // 401 — que é o desfecho de hoje, e não um 500.
  const { appSecret } = await appDaMeta();
  if (!verifyMetaSignature(rawBody, req.headers.get("x-hub-signature-256"), appSecret ?? "")) {
    return fail("unauthorized", "invalid_signature", 401, { requestId });
  }

  // O admin nasce ANTES da leitura do contrato porque a recusa também grava:
  // ela arquiva o corpo cru em `webhook_events_log` (ver
  // `lib/channels/meta/recusa-do-webhook.ts`).
  const admin = createAdminClient();

  // ─── O contrato do fio, ANTES do parser ───────────────────────────────────
  //
  // Isto era `JSON.parse(rawBody)` seguido de um `as`: cast, que não confere
  // nada em execução. `parseMetaWebhook` então faz `for (const entry of
  // envelope.entry ?? [])` — e `for...of` sobre um número LANÇA. Não há
  // try/catch em volta: a exceção subia sem ninguém tratá-la (o framework
  // responde 5xx) e a Meta reentregava em backoff um corpo que nunca melhora.
  //
  // 200 e NÃO 400 (issue #290, item 3): o 4xx faz a Meta reentregar o MESMO
  // corpo em backoff por horas — e reentrega em excesso é caminho para a WABA
  // ser suspensa. Um corpo fora do contrato não melhora com reentrega: ele é o
  // fio que mudou, e quem precisa saber disso é quem opera. Por isso o
  // desfecho é o do canal por QR (que já está na main): 200, corpo cru
  // arquivado com `status = 'error'` e o motivo, log estruturado e um aviso na
  // Central. O corpo do 200 diz que houve recusa (`accepted: false`) — não
  // finge que processou.
  //
  // O JSON quebrado continua 400 e é OUTRO caso: com HMAC válido ele só pode
  // vir de quem assinou um corpo que nunca foi o protocolo (a Meta assina o
  // que envia, e um proxy que mutile o corpo derruba a assinatura antes, em
  // 401). Não é o fio mudando de forma — é um corpo que nunca chegou a ser
  // payload.
  const leitura = lerEnvelopeMeta(rawBody);
  if (!leitura.ok) {
    if (leitura.motivo === "json_invalido") {
      return fail("invalid_request", "invalid_json", 400, { requestId });
    }
    const recusa = await registrarRecusaDoWebhookMeta(admin, {
      sessao: session,
      token,
      rawBody,
      headers: req.headers,
      campos: leitura.campos,
      requestId,
    });
    logger.error("[meta.webhook] payload fora do contrato do canal", {
      request_id: requestId,
      estagio: "conteudo",
      campos: leitura.campos,
      log_id: recusa.logId,
      arquivo: recusa.arquivo,
      aviso: recusa.aviso,
    });
    return NextResponse.json(
      {
        received: 0,
        accepted: false,
        outcomes: [`recusado:${MOTIVO_DO_CONTRATO_VIOLADO}`],
        reason: "payload_fora_do_contrato",
        // Mesma frase do dicionário: nada novo para traduzir, e o detalhe
        // operacional vai nos campos de máquina abaixo.
        detail: "payload fora do contrato do canal",
        campos: leitura.campos,
        // `error` = esta entrega acabou de ser arquivada; `ja_arquivado` = a
        // Meta reentregou a mesma entrega; `nao_arquivado` = o banco recusou a
        // escrita (e a resposta NÃO finge que existe linha). Nenhum dos três é
        // "processado".
        arquivo:
          recusa.arquivo === "novo"
            ? "error"
            : recusa.arquivo === "ja_existia"
              ? "ja_arquivado"
              : "nao_arquivado",
      },
      { status: 200, headers: { "X-Request-Id": requestId } },
    );
  }

  const eventos = parseMetaWebhook(leitura.envelope);
  const entrega = await processarEntregaMeta(admin, session, eventos, requestId);
  // Única exceção ao 200 abaixo: o histórico só pode ser pedido à Meta uma vez
  // por conexão. Se o banco não guardou a parte, ela tem de ser reenviada; o
  // resto da entrega já entrou e é reconhecido pelo `external_id`.
  if (!entrega.guardado) return fail("internal_error", "delivery_not_stored", 503, { requestId });

  // 200 SEMPRE que a assinatura confere, inclusive para evento que não nos
  // interessa: a Meta re-entrega tudo que não recebe 2xx, e recusar o que
  // ignoramos vira re-tentativa em backoff por horas.
  // `outcomes` no corpo: quem depura vê o que aconteceu com cada evento em vez de
  // ler um contador que não distingue sucesso de falha.
  return comIdDaRequisicao(NextResponse.json(
    { received: eventos.length, outcomes: entrega.desfechos },
    { status: 200 },
  ), requestId);
}
