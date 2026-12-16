/**
 * O selo com o nome do responsável na lista de conversas.
 *
 * Decisão do dono (16/12/2026): todo mundo vê todo atendimento, e o nome do
 * responsável é a marcação que diz quem cuida dele. Por isso o selo aparece em
 * TODA linha com dono humano — antes só entrava quando a página tinha mais de
 * um dono, e uma lista com um dono só escondia quem era.
 *
 * Continua fora onde não diz nada:
 *   - aba "Minhas" (`assigned_to`): toda linha é da própria pessoa;
 *   - aba que só lista automático (`comando` sem "humano"): ninguém tem dono.
 * E só entra se ao menos uma linha tem dono — o item ainda confere, linha a
 * linha, se aquele atendimento é humano.
 */
export interface FiltrosDoSeloDeAtendente {
  assigned_to?: string | null;
  comando?: readonly string[] | null;
}

export function deveMostrarAtendente(
  filtros: FiltrosDoSeloDeAtendente,
  itens: ReadonlyArray<{ assigned_to_user_id?: string | null }>,
): boolean {
  if (filtros.assigned_to) return false;
  if (filtros.comando && !filtros.comando.includes("humano")) return false;
  return itens.some((i) => Boolean(i.assigned_to_user_id));
}
