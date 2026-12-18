import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

/**
 * CATEGORIAS DE CONTATO (docs/specs/categorias-de-contato.md).
 *
 * Cliente é o padrão (leads e pacientes). As outras três tiram o contato do
 * atendimento comercial: a IA nunca responde a elas, nenhuma entra no rodízio,
 * e cada uma tem um lugar próprio na caixa de entrada:
 *
 *   - spam: só na aba Spam, sem notificação, fora da Fila e da busca das outras abas;
 *   - equipe (equipe e parceiros) e fornecedor: a conversa sem dono vai para a
 *     aba Parceiros, em vez da Fila.
 *
 * A lista é a MESMA do CHECK `contacts_contact_type_check` (migration 9631) e
 * da coluna copiada `conversations.categoria_do_contato`.
 */
export const CATEGORIAS = ["cliente", "fornecedor", "spam", "equipe"] as const;
export type Categoria = (typeof CATEGORIAS)[number];
/** As categorias que têm cor e etiqueta (cliente é o normal, sem marca). */
export type CategoriaMarcada = Exclude<Categoria, "cliente">;

export const CATEGORIAS_MARCADAS: readonly CategoriaMarcada[] = ["spam", "equipe", "fornecedor"];
/** O que a aba Parceiros mostra no lugar da Fila. */
export const CATEGORIAS_DE_PARCEIROS: readonly CategoriaMarcada[] = ["equipe", "fornecedor"];
/** O que nunca entra na Fila (nem em "esperando há mais tempo"). */
export const CATEGORIAS_FORA_DA_FILA: readonly CategoriaMarcada[] = CATEGORIAS_MARCADAS;

export const ROTULO_DA_CATEGORIA: Record<Categoria, string> = {
  cliente: "Cliente",
  fornecedor: "Fornecedor",
  spam: "Spam",
  equipe: "Equipe e parceiros",
};

export const CORES_PADRAO: Record<CategoriaMarcada, string> = {
  spam: "#EF4444",
  equipe: "#3B82F6",
  fornecedor: "#F59E0B",
};

const COR_VALIDA = /^#[0-9a-f]{6}$/i;

export function ehCorValida(cor: unknown): cor is string {
  return typeof cor === "string" && COR_VALIDA.test(cor);
}

/**
 * As cores da organização (`organizations.settings.crm.cores_das_categorias`),
 * com o padrão no lugar de toda cor ausente ou fora de `#RRGGBB`. A cor vai para
 * uma variável CSS: aceitar texto livre ali seria injetar CSS.
 */
export function coresDaOrganizacao(settings: unknown): Record<CategoriaMarcada, string> {
  const salvas =
    (settings as { crm?: { cores_das_categorias?: Record<string, unknown> } } | null | undefined)
      ?.crm?.cores_das_categorias ?? {};
  const cores = { ...CORES_PADRAO };
  for (const categoria of CATEGORIAS_MARCADAS) {
    const cor = salvas[categoria];
    if (ehCorValida(cor)) cores[categoria] = cor.toUpperCase();
  }
  return cores;
}

/** As palavras que, digitadas sozinhas na busca, pedem uma categoria. */
const PALAVRAS: Record<string, CategoriaMarcada> = {
  spam: "spam",
  fornecedor: "fornecedor",
  fornecedores: "fornecedor",
  parceiro: "equipe",
  parceiros: "equipe",
  equipe: "equipe",
};

/**
 * A categoria que o termo da busca pede, ou `null` para busca normal.
 *
 * Só o termo INTEIRO conta ("fornecedor de gás" é busca por nome). "cliente"
 * fica de fora: casaria quase a caixa inteira.
 */
export function categoriaDoTermo(termo: string): CategoriaMarcada | null {
  return PALAVRAS[termoSemAcento(termo.trim())] ?? null;
}

export function ehCategoria(valor: unknown): valor is Categoria {
  return typeof valor === "string" && (CATEGORIAS as readonly string[]).includes(valor);
}
