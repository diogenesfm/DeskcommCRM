/**
 * A MENSAGEM AGENDADA FALHOU: tentar de novo sozinho, ou avisar logo?
 *
 * São até 2 novas tentativas, 3 minutos entre elas. Depois disso, ou quando
 * insistir não ajuda, quem agendou é avisado (`aviso-de-falha.ts`).
 *
 * - `tentar`: há prova de que não chegou. O pedido nem alcançou o canal, o canal
 *   recusou (4xx) ou respondeu erro próprio (500/503), ou aceitou e depois avisou
 *   que não entregou (a linha tem `external_id`). Como um 500 às vezes vem depois
 *   de a mensagem sair, quem reenvia procura antes o eco dela na conversa.
 * - `pode_ter_chegado`: TODO o resto, inclusive o erro que o CRM não conhece.
 *   Mandar de novo por conta própria poderia repetir a mensagem para o cliente,
 *   então uma pessoa confere antes (a mesma doutrina de `messaging/reenvio.ts`).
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
/** Recusas conhecidas em que nada saiu. */
const NAO_SAIU = new Set(["ack_error", "storage_sign_failed", "131000", "131052", "131053"]);
/** O canal respondeu e disse que não: 4xx (menos 408, tempo esgotado), 500 e 503. */
const RECUSA_DO_CANAL = /(?:^|\D)(?!408)(?:4\d\d|500|503)(?!\d)/;

export function tratamentoDaFalha(m: {
  error_code: string | null;
  error_message: string | null;
  metadata: unknown;
  /** Só existe quando o canal ACEITOU a mensagem: a falha veio depois, no aviso de entrega. */
  external_id?: string | null;
}): TratamentoDaFalha {
  const codigo = m.error_code ?? "";
  if (FALHA_SEM_REENVIO.has(codigo) || NAO_ADIANTA.has(codigo) || codigo.startsWith("pre_go_live")) return "nao_adianta";
  if (codigo === "send_timeout") return "pode_ter_chegado";
  const registro = ((m.metadata ?? {}) as Record<string, unknown>)[CHAVE_DA_FALHA_DE_ENVIO] as
    | { nao_chegou?: unknown; status_http?: unknown }
    | undefined;
  if (registro?.nao_chegou === true || NAO_SAIU.has(codigo) || m.external_id) return "tentar";
  const resposta = typeof registro?.status_http === "number" ? String(registro.status_http) : (m.error_message ?? "");
  return RECUSA_DO_CANAL.test(resposta) && !/time[d ]*[- ]?out/i.test(resposta) ? "tentar" : "pode_ter_chegado";
}
