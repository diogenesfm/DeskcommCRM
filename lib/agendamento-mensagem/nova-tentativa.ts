/**
 * A MENSAGEM AGENDADA FALHOU: tentar de novo sozinho, ou avisar logo?
 *
 * São até 2 novas tentativas, 3 minutos entre elas. Depois disso, ou quando
 * insistir não ajuda, quem agendou é avisado (`aviso-de-falha.ts`).
 *
 * - `tentar`: nada chegou ao cliente, até onde o CRM sabe. O `ack_error` entra
 *   aqui: o WhatsApp devolveu erro, e os 3 minutos dão tempo de uma confirmação
 *   atrasada mostrar que chegou (aí a linha deixa de estar em falha).
 * - `pode_ter_chegado`: o canal não respondeu. Mandar de novo por conta própria
 *   poderia repetir a mensagem para o cliente, então uma pessoa confere antes.
 * - `nao_adianta`: número sem WhatsApp, canal excluído, janela fechada, limite de
 *   spam. Insistir não resolve, e em limite de spam piora.
 *
 * Puro, sem I/O.
 */
import { CHAVE_DA_FALHA_DE_ENVIO } from "@/lib/channels/falha-de-envio";
import { FALHA_SEM_REENVIO } from "@/lib/messaging/reenvio";

export const MAX_NOVAS_TENTATIVAS = 2;
export const ESPERA_DA_NOVA_TENTATIVA_MS = 3 * 60_000;

export type TratamentoDaFalha = "tentar" | "pode_ter_chegado" | "nao_adianta";

const NAO_ADIANTA = new Set(["channel_disabled", "131047", "numero_sem_whatsapp"]);
const SEM_RESPOSTA = /time[d ]*[- ]?out|abort|econnreset|epipe|socket hang up|terminated|other side closed|fetch failed/i;

export function tratamentoDaFalha(m: {
  error_code: string | null;
  error_message: string | null;
  metadata: unknown;
}): TratamentoDaFalha {
  const codigo = m.error_code ?? "";
  if (FALHA_SEM_REENVIO.has(codigo) || NAO_ADIANTA.has(codigo) || codigo.startsWith("pre_go_live")) return "nao_adianta";
  if (codigo === "send_timeout") return "pode_ter_chegado";
  const registro = ((m.metadata ?? {}) as Record<string, unknown>)[CHAVE_DA_FALHA_DE_ENVIO] as { nao_chegou?: unknown } | undefined;
  if (registro?.nao_chegou === true) return "tentar";
  return SEM_RESPOSTA.test(m.error_message ?? "") ? "pode_ter_chegado" : "tentar";
}
