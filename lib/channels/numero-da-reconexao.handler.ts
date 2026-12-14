/**
 * CONSUMIDOR: a conexão voltou → o número é o mesmo de antes?
 *
 * O porquê está em `./numero-da-reconexao.ts`. Lê o evento da conexão
 * (`channel_session.status_changed`), e na volta a `WORKING` compara o número
 * ao vivo (`me.id`) com o gravado. Diferente: desfaz a ligação nova. Falha ao
 * ler o transporte: tenta de novo (o número errado não pode ficar ligado por
 * descuido).
 *
 * Roda também em organização parada: recusar é proteger, não falar para fora.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { logger } from "@/lib/logger";
import { conexaoVoltou, EVENTO_STATUS_DA_CONEXAO } from "@/lib/messaging/fila-ao-reconectar";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWahaClient, type WahaClient } from "@/lib/waha/client";

import { lerCanalDaConferencia, mesmoNumero, recusarOutroNumero, numeroQueValeAgora, trocaLiberada } from "./numero-da-reconexao";

const CONSUMER_KEY = "channels.numero_da_reconexao";

const resultado = (status: HandlerResult["status"], detail: string, retryAt?: number): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  detail,
  ...(retryAt !== undefined ? { retry_at: new Date(retryAt).toISOString() } : {}),
});

export async function tratarNumeroDaReconexao(
  row: EventRow,
  deps: { admin?: SupabaseClient; waha?: Pick<WahaClient, "getVerifiedSession" | "logoutSession"> | null } = {},
): Promise<HandlerResult> {
  const p = (row.payload ?? {}) as Record<string, unknown>;
  if (!conexaoVoltou(p)) return resultado("skipped", "nao_e_volta_da_conexao");
  const canalId = typeof p.channel_session_id === "string" ? p.channel_session_id : null;
  if (!canalId) return resultado("skipped", "payload_sem_conexao");
  const waha = deps.waha === undefined ? getWahaClient() : deps.waha;
  if (!waha) return resultado("skipped", "sem_servico_do_whatsapp");
  const admin = deps.admin ?? createAdminClient();
  const org = row.organization_id;
  const tentarDeNovo = (motivo: string) => resultado("retry", motivo, Date.now() + 30_000);

  let canal;
  try {
    canal = await lerCanalDaConferencia(admin, org, canalId);
  } catch (e) {
    return tentarDeNovo(e instanceof Error ? e.message : "leitura do canal falhou");
  }
  if (!canal || canal.provider !== "waha" || !canal.waha_session_name || !canal.phone_number) {
    return resultado("skipped", "sem_numero_gravado");
  }
  if (trocaLiberada(canal)) return resultado("ok", "troca_liberada");

  let jid: string | null;
  try {
    jid = numeroQueValeAgora(await waha.getVerifiedSession(canal.waha_session_name));
  } catch (e) {
    return tentarDeNovo(e instanceof Error ? e.message : "leitura do transporte falhou");
  }
  const conferencia = mesmoNumero(canal.phone_number, jid);
  if (conferencia !== "diferente") return resultado("ok", conferencia);

  try {
    await recusarOutroNumero(admin, waha, {
      organizationId: org,
      canalId,
      sessao: canal.waha_session_name,
      gravado: canal.phone_number,
      conectado: jid,
    });
  } catch (e) {
    return tentarDeNovo(e instanceof Error ? e.message : "logout falhou");
  }
  logger.warn("[numero-da-reconexao] QR lido por outro número: ligação desfeita", {
    organization_id: org,
    channel_session_id: canalId,
  });
  return resultado("ok", "diferente_recusado");
}

export const numeroDaReconexaoHandler: EventHandler = {
  key: CONSUMER_KEY,
  naOrgParada: "roda",
  events: [EVENTO_STATUS_DA_CONEXAO],
  handle: (row) => tratarNumeroDaReconexao(row),
};
