/**
 * Programa de Parceiros — a fila dos pedidos que não saíram na hora.
 *
 * O pedido que chegou fora das 8h às 21h, ou que o freio do número segurou,
 * vira um evento `parceiros.whatsapp_na_fila` com `next_attempt_at` na hora de
 * tentar de novo. O dreno do `event_log` (cron e worker) chama este consumidor,
 * que faz a MESMA tentativa da rota (`tentarEnviar`). Para esperar mais, devolve
 * `retry` com a nova hora — o dreno reagenda sem gastar tentativa.
 */
import { randomUUID } from "node:crypto";

import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { configDosParceiros } from "./config";
import { tentarEnviar, type PedidoValido } from "./pedido";
import { depsDoPedidoSupabase, EVENTO_DA_FILA } from "./pedido-supabase";

const KEY = "parceiros.fila_de_whatsapp";

interface LinhaDoPedido {
  id: string;
  pedido_id: string;
  telefone: string;
  texto: string;
  modelo: string | null;
  parametros: unknown;
  origem: PedidoValido["origem"];
  status: string;
  tentativas: number;
}

async function handle(row: EventRow): Promise<HandlerResult> {
  const config = configDosParceiros();
  if (!config || config.organizationId !== row.organization_id || !row.entity_id) {
    return { consumer_key: KEY, status: "skipped", detail: "integracao_desligada_ou_outra_org" };
  }
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("parceiros_whatsapp_pedidos")
    .select("id, pedido_id, telefone, texto, modelo, parametros, origem, status, tentativas")
    .eq("organization_id", config.organizationId)
    .eq("id", row.entity_id)
    .maybeSingle();
  if (error) {
    return {
      consumer_key: KEY,
      status: "retry",
      retry_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      detail: "leitura_do_pedido_falhou",
    };
  }
  const linha = data as LinhaDoPedido | null;
  if (!linha || linha.status !== "na_fila") {
    return { consumer_key: KEY, status: "skipped", detail: "pedido_fora_da_fila" };
  }

  const pedido: PedidoValido = {
    pedidoId: linha.pedido_id,
    telefone: linha.telefone,
    texto: linha.texto,
    modelo: linha.modelo,
    parametros: Array.isArray(linha.parametros) ? linha.parametros : [],
    origem: linha.origem,
  };
  const deps = depsDoPedidoSupabase(admin, config, `parceiros-fila:${randomUUID()}`);
  try {
    const desfecho = await tentarEnviar(deps, pedido, linha.id, linha.tentativas);
    if (desfecho.tipo === "reagendar") {
      return { consumer_key: KEY, status: "retry", retry_at: desfecho.quando.toISOString(), detail: desfecho.motivo };
    }
    return { consumer_key: KEY, status: "ok", detail: desfecho.tipo };
  } catch (erro) {
    logger.warn("[parceiros] tentativa da fila não registrou o desfecho", {
      organizationId: config.organizationId,
      pedido: linha.id,
      error: erro instanceof Error ? erro.message : String(erro),
    });
    return {
      consumer_key: KEY,
      status: "retry",
      retry_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      detail: "desfecho_nao_registrado",
    };
  }
}

export const parceirosFilaHandler: EventHandler = {
  key: KEY,
  // Sai para fora (WhatsApp): organização parada não envia.
  naOrgParada: "pula",
  events: [EVENTO_DA_FILA],
  handle,
};
