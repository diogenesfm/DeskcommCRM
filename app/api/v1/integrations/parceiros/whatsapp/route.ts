/**
 * POST /api/v1/integrations/parceiros/whatsapp — o sistema de Parceiros da
 * Clínica Elementus pede o envio de uma mensagem de WhatsApp pelo CRM.
 *
 * Contrato combinado com o outro lado (docs/specs/integracao-parceiros.md), e
 * por isso as respostas seguem o formato DELE, não o envelope `{ data }` da casa:
 *   200 {"status": "enviado" | "na_fila", "mensagem_id"}
 *   409 id repetido · 422 {"motivo": "sem_whatsapp" | "optout" | "numero_invalido"}
 *   429/503 erro temporário (o Parceiros tenta de novo na próxima rodada).
 *
 * Autenticação: `Authorization: Bearer <PARCEIROS_TOKEN>`, segredo do `.env` da
 * instalação. A organização e o número de saída também vêm do `.env`, nunca do
 * corpo. Sem as variáveis, a rota responde 503 (integração desligada).
 * O limite conta FALHAS de autenticação por IP, como `tenants/provision`.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { checkRateLimit, peekRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { comIdDaRequisicao } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { configDosParceiros, tokenConfere } from "@/lib/integracoes/parceiros/config";
import { receberPedido } from "@/lib/integracoes/parceiros/pedido";
import { depsDoPedidoSupabase } from "@/lib/integracoes/parceiros/pedido-supabase";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const FALHAS_POR_MINUTO = 10;
const TAMANHO_MAXIMO_DO_CORPO = 32 * 1024;

function responder(status: number, corpo: unknown, requestId: string, extras: Record<string, string> = {}) {
  // Formato do Parceiros, não o envelope da casa; o carimbo é a régua única (#4107).
  return comIdDaRequisicao(NextResponse.json(corpo, { status, headers: extras }), requestId);
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const config = configDosParceiros();
  if (!config) return responder(503, { erro: "integracao_desligada" }, requestId);

  const ip = ipDoCliente(req.headers);
  const balde = ip === null ? null : `parceiros_whatsapp:falha:ip:${ip}`;
  if (balde !== null && (await peekRateLimit(balde, 60)) >= FALHAS_POR_MINUTO) {
    return responder(429, { erro: "muitas_tentativas" }, requestId, { "Retry-After": "60" });
  }
  if (!tokenConfere(req.headers.get("authorization"), config.token)) {
    if (balde !== null) await checkRateLimit(balde, FALHAS_POR_MINUTO, 60);
    return responder(401, { erro: "nao_autorizado" }, requestId);
  }

  let bruto: unknown;
  try {
    const texto = await req.text();
    if (texto.length > TAMANHO_MAXIMO_DO_CORPO) {
      return responder(413, { erro: "corpo_grande_demais" }, requestId);
    }
    bruto = JSON.parse(texto);
  } catch {
    return responder(400, { erro: "pedido_invalido", detalhes: ["corpo: JSON inválido"] }, requestId);
  }

  const resposta = await receberPedido(depsDoPedidoSupabase(createAdminClient(), config, requestId), bruto);

  if (resposta.http === 200 || resposta.http === 422) {
    // `mensagem_id` é sempre uuid: o da mensagem enviada ou o da reserva na fila.
    const mensagemId = resposta.http === 200 ? resposta.corpo.mensagem_id : null;
    void audit({
      action: "parceiros.whatsapp_pedido",
      organizationId: config.organizationId,
      resourceType: "parceiros_pedido",
      resourceId: mensagemId,
      requestId,
      metadata: {
        actor_type: "api_token",
        actor_id: "programa-de-parceiros",
        http: resposta.http,
        resultado: resposta.http === 200 ? resposta.corpo.status : resposta.corpo.motivo,
      },
    }).catch((erro: unknown) => {
      logger.warn("[parceiros] auditoria do pedido não gravada", {
        error: erro instanceof Error ? erro.message : String(erro),
      });
    });
  }

  return responder(resposta.http, resposta.corpo, requestId);
}
