/**
 * "A última fala desta conversa é nossa, dada pelo celular?" — a régua que tira
 * a conversa da Fila.
 *
 * Parte do atendimento ainda acontece no celular, fora do CRM. Pelo CRM, quem
 * responde primeiro vira dono e a conversa sai da Fila; pelo celular não há
 * quem assumir, e a conversa ficava na Fila como se ninguém tivesse respondido
 * (pior: a resposta pelo celular pausa a IA, o que a levava PARA a Fila). Desde
 * a migration 9636 a ingestão carimba `respondida_pelo_celular_em` em cada
 * resposta genuína pelo celular, e a conversa está respondida enquanto esse
 * carimbo for igual ou posterior à última mensagem do cliente. Quando o cliente
 * escreve de novo, ela volta para a Fila sozinha. Status, dono e `awaiting_since`
 * não mudam.
 *
 * O banco responde a mesma pergunta em `public.respondida_pelo_celular(c)` (o
 * filtro da Fila, do contador e da posição); esta função é o espelho para a tela
 * (selo na linha e tempo real). Os dois são casados por
 * `tests/invariants/respondida-pelo-celular.test.ts`.
 */

/** O campo calculado que o PostgREST expõe em `conversations`. */
export const COLUNA_RESPONDIDA_PELO_CELULAR = "respondida_pelo_celular";

export interface FatosDaRespostaPeloCelular {
  respondida_pelo_celular_em?: string | null;
  last_inbound_at?: string | null;
}

function instante(valor: string | null | undefined): number | null {
  if (!valor) return null;
  const ms = new Date(valor).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** Espelho de `public.respondida_pelo_celular(conversations)`. */
export function respondidaPeloCelular(c: FatosDaRespostaPeloCelular): boolean {
  const resposta = instante(c.respondida_pelo_celular_em);
  if (resposta === null) return false;
  const cliente = instante(c.last_inbound_at);
  return cliente === null || resposta >= cliente;
}

/**
 * "Esta conversa espera uma resposta nossa?" — a régua da Fila, inteira:
 *   - `awaiting_since` preenchido: alguém de fato escreveu (ou a conversa foi
 *     posta na fila). Conversa aberta em que o cliente nunca falou não espera
 *     ninguém, e eram 708 das 1.516 da Fila em 18/12/2026;
 *   - a última fala não é nossa, dada pelo celular;
 *   - não é grupo: em grupo ninguém "responde" a conversa, e todo grupo sem dono
 *     ficava na Fila para sempre. Quem filtra "só grupos" continua a vê-los.
 */
export function aguardaResposta(
  c: FatosDaRespostaPeloCelular & { awaiting_since?: string | null; is_group?: boolean | null },
  opcoes: { grupos?: boolean } = {},
): boolean {
  if (c.is_group && !opcoes.grupos) return false;
  return Boolean(c.awaiting_since) && !respondidaPeloCelular(c);
}

/**
 * Aplica, NA MESMA consulta, o corte da Fila (espelho de `aguardaResposta`): só
 * conversas que ainda aguardam resposta. Lista, contador e posição chamam esta
 * função, para a aba, o número dela e a posição que o cliente ouve contarem o
 * mesmo conjunto.
 */
export function soQuemAguardaResposta<Q>(consulta: Q, opcoes: { grupos?: boolean } = {}): Q {
  // Sem `Q extends { eq(...): Q }` de propósito: com o construtor do PostgREST
  // essa restrição recursiva estoura o TypeScript (TS2589, "excessively deep").
  // Todo construtor de consulta do supabase-js tem `.eq` que devolve o próprio tipo.
  type Consulta = {
    eq(coluna: string, valor: boolean): Consulta;
    not(coluna: string, operador: "is", valor: null): Consulta;
  };
  const q = (consulta as unknown as Consulta)
    .eq(COLUNA_RESPONDIDA_PELO_CELULAR, false)
    .not("awaiting_since", "is", null);
  return (opcoes.grupos ? q : q.eq("is_group", false)) as unknown as Q;
}
