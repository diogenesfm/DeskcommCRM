/**
 * O que o menu da conversa oferece para a categoria do contato
 * (docs/specs/categorias-de-contato.md): as outras três, na ordem do uso mais
 * provável. No spam, o resgate para fornecedor vem primeiro, com nome próprio.
 */
import { ehCategoria, type Categoria } from "@/lib/contacts/categorias";

export interface OpcaoDeCategoria {
  categoria: Categoria;
  /** Em português: a tela passa pelo `t()`. */
  rotulo: string;
}

const MARCAR: Record<Categoria, string> = {
  cliente: "Voltar a cliente",
  spam: "Marcar como spam",
  equipe: "Marcar como equipe e parceiros",
  fornecedor: "Marcar como fornecedor",
};

const ORDEM: Record<Categoria, Categoria[]> = {
  cliente: ["spam", "equipe", "fornecedor"],
  spam: ["fornecedor", "cliente", "equipe"],
  fornecedor: ["cliente", "equipe", "spam"],
  equipe: ["cliente", "fornecedor", "spam"],
};

export function opcoesDeCategoria(atual: unknown): OpcaoDeCategoria[] {
  const categoria: Categoria = ehCategoria(atual) ? atual : "cliente";
  return ORDEM[categoria].map((alvo) => ({
    categoria: alvo,
    rotulo:
      categoria === "spam" && alvo === "fornecedor"
        ? "Não é spam: é fornecedor"
        : categoria === "spam" && alvo === "cliente"
          ? "Não é spam: é cliente"
          : MARCAR[alvo],
  }));
}
