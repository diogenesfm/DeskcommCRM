/**
 * O QUE A PESSOA ESCREVEU COM A CONEXÃO CAÍDA SAI QUANDO ELA VOLTA.
 *
 * ─── O defeito ──────────────────────────────────────────────────────────────
 *
 * Com a conexão fora de `WORKING`, o envio grava a mensagem `queued` com
 * `queued_reason = channel_session_not_working` (`app/api/v1/messages/_handler.ts`)
 * e não chama o transporte. Até aqui, certo: nada saiu, nada se perdeu. O
 * problema era o depois. O resgate do watchdog (`redriveQueued`) só olha IA,
 * automação e sistema; o reenvio desacelerado só era pedido para o canal que
 * mandou ir devagar. A mensagem da PESSOA não tinha dono: com a conexão de
 * volta, ficava `queued` para sempre, e o `recover-stuck-messages` só abria um
 * aviso na Central depois de 15 minutos.
 *
 * Medido numa avaliação com um provedor de mentira: três mensagens escritas com a
 * conexão parada, conexão de volta, seis minutos de espera — nenhuma saiu.
 *
 * ─── O conserto ─────────────────────────────────────────────────────────────
 *
 * A mudança de status da conexão já vira linha em `event_log`
 * (`channel_session.status_changed`, pelo trigger `trg_channel_sessions_status_audit`),
 * mas como REGISTRO: nascia `done` e ninguém lia. A migration 9514 tira o tipo
 * da lista de registro e `./fila-ao-reconectar.handler.ts` passa a consumi-lo:
 * quando a conexão VOLTA a `WORKING`, ele pede o reenvio desacelerado
 * (`./reenvio-desacelerado.ts`) de cada mensagem da pessoa que esperava por ela.
 * Quem envia é o consumidor que já existe, com todas as guardas dele: a mesma
 * linha `queued` (nenhuma bolha nova), a trava por `updated_at`, a ordem da
 * conversa e o teto de tentativas.
 *
 * Envio em dobro não acontece: a mensagem `queued` por estes motivos nunca
 * chegou ao transporte (ver `lib/channels/envio-nao-chegou.ts` para o segundo
 * motivo), e a trava do consumidor garante um envio só mesmo com dois pedidos.
 */
import { MOTIVO_CANAL_INALCANCAVEL } from "@/lib/channels/envio-nao-chegou";

/** O motivo que o envio grava quando a conexão não está `WORKING`. */
export const MOTIVO_CONEXAO_FORA = "channel_session_not_working";

/** Os motivos de espera que acabam quando a conexão volta. */
export const MOTIVOS_QUE_ESPERAM_A_CONEXAO: readonly string[] = [MOTIVO_CONEXAO_FORA, MOTIVO_CANAL_INALCANCAVEL];

/** O evento que o trigger da conexão emite a cada mudança de status. */
export const EVENTO_STATUS_DA_CONEXAO = "channel_session.status_changed";

/**
 * Até quando uma mensagem esperando a conexão ainda sai sozinha. Depois disso
 * ela continua `queued`, visível, e a pessoa decide pelo botão de reenviar: um
 * recado de ontem saindo do nada é pior do que não sair.
 */
export const JANELA_DA_FILA_AO_RECONECTAR_MS = 24 * 60 * 60 * 1000;

/** Teto de mensagens por volta da conexão; a próxima volta pega o resto. */
export const LIMITE_POR_VOLTA = 500;

/** A conexão VOLTOU a funcionar (e não só mudou de um estado parado para outro). */
export function conexaoVoltou(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const p = payload as { from_status?: unknown; to_status?: unknown };
  return p.to_status === "WORKING" && p.from_status !== "WORKING";
}

/** A mensagem ainda espera a conexão e é da pessoa (IA e automação têm outro dono). */
export function esperaAConexao(m: { sent_via: string | null; metadata: Record<string, unknown> | null }): boolean {
  const motivo = m.metadata?.queued_reason;
  return m.sent_via === "user" && typeof motivo === "string" && MOTIVOS_QUE_ESPERAM_A_CONEXAO.includes(motivo);
}
