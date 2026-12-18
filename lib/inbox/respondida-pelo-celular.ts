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
 * Aplica, NA MESMA consulta, o corte da Fila: só conversas que ainda aguardam
 * resposta. Lista, contador e posição chamam esta função, para a aba, o número
 * dela e a posição que o cliente ouve contarem o mesmo conjunto.
 */
export function soQuemAguardaResposta<Q>(consulta: Q): Q {
  // Sem `Q extends { eq(...): Q }` de propósito: com o construtor do PostgREST
  // essa restrição recursiva estoura o TypeScript (TS2589, "excessively deep").
  // Todo construtor de consulta do supabase-js tem `.eq` que devolve o próprio tipo.
  return (consulta as unknown as { eq(coluna: string, valor: boolean): Q }).eq(
    COLUNA_RESPONDIDA_PELO_CELULAR,
    false,
  );
}
