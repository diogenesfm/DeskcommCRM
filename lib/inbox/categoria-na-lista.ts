import {
  CATEGORIAS_FORA_DA_FILA,
  categoriaDoTermo,
  type Categoria,
} from "@/lib/contacts/categorias";

/**
 * A CATEGORIA DO CONTATO NA LISTA E NAS CONTAGENS (docs/specs/categorias-de-contato.md).
 *
 * Uma régua só para a lista (`app/api/v1/conversations/_handler.ts`) e para as
 * contagens das abas (`counts/route.ts`). Filtra pela cópia na conversa
 * (`conversations.categoria_do_contato`, migration 9631), nunca por lista de ids.
 *
 *   - pedindo categorias (aba Spam, aba Parceiros, filtro Categoria): só elas;
 *   - sem pedido: spam fica fora; na Fila saem também equipe e fornecedor;
 *   - a busca pela palavra "spam" libera o spam (é assim que se acha um spam
 *     fora da aba dele).
 */
export type FiltroDeCategoria =
  | { modo: "so"; categorias: Categoria[] }
  | { modo: "sem"; categorias: Categoria[] };

export function filtroDeCategoria(pedido: {
  categorias?: readonly Categoria[];
  fila: boolean;
  termo?: string | null;
}): FiltroDeCategoria | null {
  if (pedido.categorias && pedido.categorias.length > 0) {
    return { modo: "so", categorias: [...pedido.categorias] };
  }
  const fora: Categoria[] = pedido.fila ? [...CATEGORIAS_FORA_DA_FILA] : ["spam"];
  const pedidaNaBusca = pedido.termo ? categoriaDoTermo(pedido.termo) : null;
  const restantes = fora.filter((c) => c !== pedidaNaBusca);
  return restantes.length > 0 ? { modo: "sem", categorias: restantes } : null;
}

/**
 * A condição que a busca acrescenta ao seu `or` quando o termo é o nome de uma
 * categoria ("spam", "fornecedores", "parceiros"...). Termo comum: `null`.
 */
export function condicaoDeBuscaPorCategoria(termo: string): string | null {
  const categoria = categoriaDoTermo(termo);
  return categoria ? `categoria_do_contato.eq.${categoria}` : null;
}

interface ConsultaFiltravel<Q> {
  in(coluna: string, valores: readonly string[]): Q;
  not(coluna: string, operador: string, valor: string): Q;
}

export function aplicarFiltroDeCategoria<Q extends ConsultaFiltravel<Q>>(
  query: Q,
  filtro: FiltroDeCategoria | null,
): Q {
  if (!filtro) return query;
  if (filtro.modo === "so") return query.in("categoria_do_contato", filtro.categorias);
  return query.not("categoria_do_contato", "in", `(${filtro.categorias.join(",")})`);
}
