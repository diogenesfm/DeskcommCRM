/**
 * CONSUMIDOR: a conexão voltou → o que a pessoa deixou na fila sai.
 *
 * O porquê está em `./fila-ao-reconectar.ts`. Este arquivo só lê o evento da
 * conexão (`channel_session.status_changed`), acha as mensagens da pessoa que
 * esperavam por ela e pede, para cada uma, o reenvio desacelerado
 * (`message.throttled_resend_requested`). Quem envia de fato é
 * `./reenvio-desacelerado.handler.ts`, com a trava, a ordem e o teto de lá.
 *
 * Organização parada: pula — reenviar é falar para fora.
 */
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { logger } from "@/lib/logger";
import { conferirNumeroAoVivo, type ConferenciaDoNumero } from "@/lib/channels/numero-da-reconexao";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  conexaoVoltou,
  esperaAConexao,
  EVENTO_STATUS_DA_CONEXAO,
  JANELA_DA_FILA_AO_RECONECTAR_MS,
  LIMITE_POR_VOLTA,
} from "./fila-ao-reconectar";
import { pedirReenvioDoDesacelerado } from "./reenvio-desacelerado";

const CONSUMER_KEY = "messages.fila_ao_reconectar";

const resultado = (status: HandlerResult["status"], detail: string, retryAt?: number): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  detail,
  ...(retryAt !== undefined ? { retry_at: new Date(retryAt).toISOString() } : {}),
});

interface LinhaNaFila {
  id: string;
  sent_via: string | null;
  metadata: Record<string, unknown> | null;
}

export async function tratarFilaAoReconectar(
  row: EventRow,
  deps: {
    admin?: SupabaseClient;
    agora?: () => number;
    pedir?: typeof pedirReenvioDoDesacelerado;
    conferirNumero?: (admin: SupabaseClient, org: string, canalId: string) => Promise<ConferenciaDoNumero>;
  } = {},
): Promise<HandlerResult> {
  const p = (row.payload ?? {}) as Record<string, unknown>;
  if (!conexaoVoltou(p)) return resultado("skipped", "nao_e_volta_da_conexao");
  const sessao = typeof p.channel_session_id === "string" ? p.channel_session_id : null;
  if (!sessao) return resultado("skipped", "payload_sem_conexao");

  const agora = deps.agora?.() ?? Date.now();
  const admin = deps.admin ?? createAdminClient();
  const org = row.organization_id;

  // Conexão ligada a OUTRO número (docs/specs/permissoes-por-cargo.md) vai ser
  // desfeita por `channels.numero_da_reconexao`: nada da fila sai por ela.
  try {
    const conferir = deps.conferirNumero ?? conferirNumeroAoVivo;
    if ((await conferir(admin, org, sessao)) === "diferente") {
      return resultado("skipped", "outro_numero");
    }
  } catch (e) {
    return resultado("retry", `conferência do número falhou: ${e instanceof Error ? e.message : "erro"}`, agora + 30_000);
  }

  // A ordem de criação é a ordem em que o pedido nasce; a ordem de SAÍDA quem
  // garante é o consumidor do reenvio (a de trás espera a da frente).
  const { data, error } = await admin
    .from("messages")
    .select("id, sent_via, metadata")
    .eq("organization_id", org)
    .eq("channel_session_id", sessao)
    .eq("direction", "outbound")
    .eq("status", "queued")
    .eq("sent_via", "user")
    .gt("created_at", new Date(agora - JANELA_DA_FILA_AO_RECONECTAR_MS).toISOString())
    .order("created_at", { ascending: true })
    .limit(LIMITE_POR_VOLTA);
  if (error) return resultado("retry", `leitura da fila falhou: ${error.message}`, agora + 30_000);

  const naFila = ((data as LinhaNaFila[] | null) ?? []).filter(esperaAConexao);
  const pedir = deps.pedir ?? pedirReenvioDoDesacelerado;
  for (const m of naFila) {
    await pedir(admin, {
      organizationId: org,
      messageId: m.id,
      queuedReason: m.metadata!.queued_reason as string,
      esperaMs: 0,
    });
  }
  if (naFila.length > 0) {
    logger.info("[fila-ao-reconectar] conexão de volta: reenvio pedido", {
      organization_id: org,
      channel_session_id: sessao,
      mensagens: naFila.length,
    });
  }
  return resultado("ok", `pedidos_${naFila.length}`);
}

export const filaAoReconectarHandler: EventHandler = {
  key: CONSUMER_KEY,
  // Reenviar é falar com o cliente: numa organização parada, não.
  naOrgParada: "pula",
  events: [EVENTO_STATUS_DA_CONEXAO],
  handle: (row) => tratarFilaAoReconectar(row),
};
