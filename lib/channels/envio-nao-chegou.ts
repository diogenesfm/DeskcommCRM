/**
 * O PEDIDO DE ENVIO NÃO CHEGOU AO CANAL — e isso dá para afirmar.
 *
 * ─── Por que este arquivo existe ────────────────────────────────────────────
 *
 * A doutrina do WAHA (`docs/doctrine/waha.md`) diz que envio em dobro é pior
 * que não-envio, e por isso uma falha de transporte vira `failed` e ninguém
 * reenvia sozinho: depois que o pedido saiu, não há como saber se o WhatsApp
 * entregou. Essa regra continua de pé.
 *
 * Mas há um pedaço das falhas em que NÃO existe dúvida nenhuma: o erro
 * acontece ANTES da conexão com o transporte ser aberta. Endereço que não
 * resolve, conexão recusada, rede ou host inalcançável, estouro do tempo de
 * CONECTAR. Nesses casos nenhum byte do pedido chegou ao WAHA — reenviar não
 * duplica, porque a primeira tentativa não existiu do lado de lá.
 *
 * Medido numa avaliação com o contêiner do WAHA parado: a mensagem da pessoa
 * virava `failed waha_error` na hora e ficava ali, enquanto o mesmo envio dois
 * minutos depois, com o WAHA de volta, teria saído. Quem perdia era o cliente.
 *
 * ─── O que NÃO entra, de propósito ──────────────────────────────────────────
 *
 * `ECONNRESET`, "socket hang up", resposta cortada, estouro do tempo de
 * RESPOSTA (`waha_timeout`) e qualquer HTTP devolvido pelo transporte: em todos
 * eles o pedido pode ter chegado. São exatamente o caso que a doutrina protege,
 * e seguem `failed`.
 *
 * ─── Como se lê o erro ──────────────────────────────────────────────────────
 *
 * O `fetch` do Node (undici) lança `TypeError("fetch failed")` com a causa
 * real em `.cause` — às vezes encadeada mais uma vez. O código é procurado na
 * corrente de causas, até uma profundidade curta.
 */

/** Códigos de erro que só existem ANTES de a conexão ser aberta. */
const CODIGOS_ANTES_DE_CONECTAR = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** Motivo gravado em `messages.metadata.queued_reason` quando o transporte não foi alcançado. */
export const MOTIVO_CANAL_INALCANCAVEL = "channel_unreachable";

const PROFUNDIDADE_MAXIMA = 5;

function codigoDe(valor: unknown): string | null {
  if (!valor || typeof valor !== "object") return null;
  const codigo = (valor as { code?: unknown }).code;
  return typeof codigo === "string" ? codigo : null;
}

/**
 * `true` só quando dá para AFIRMAR que o pedido não chegou ao transporte.
 * Na dúvida, `false` — e o envio segue a regra de sempre (`failed`).
 */
export function envioNaoChegouAoCanal(erro: unknown): boolean {
  let atual: unknown = erro;
  for (let i = 0; i < PROFUNDIDADE_MAXIMA && atual; i++) {
    const codigo = codigoDe(atual);
    if (codigo && CODIGOS_ANTES_DE_CONECTAR.has(codigo)) return true;
    atual = atual && typeof atual === "object" ? (atual as { cause?: unknown }).cause : null;
  }
  return false;
}

/**
 * Espera antes da próxima tentativa, crescendo a cada uma:
 * 30 s, 60 s, 2 min, 4 min e 5 min (teto do reenvio desacelerado).
 */
export function esperaParaCanalInalcancavel(tentativasFeitas: number): number {
  const n = Number.isFinite(tentativasFeitas) && tentativasFeitas > 0 ? Math.floor(tentativasFeitas) : 0;
  return Math.min(30_000 * 2 ** n, 5 * 60_000);
}
