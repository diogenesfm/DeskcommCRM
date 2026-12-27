import { palavrasDaBusca, termoSemAcento } from "@/lib/inbox/termo-de-busca";

/** Palavras que não ajudam a achar nada: «como agendar uma mensagem» busca «agendar mensagem». */
const VAZIAS = new Set(
  "a o as os um uma uns umas de do da dos das e em no na nos nas para pra por com como que se meu minha onde fica quero ver".split(" "),
);

/** As palavras que valem na busca. Frase só de palavras vazias vale inteira. */
export function palavrasQueValem(busca: string): string[] {
  const todas = palavrasDaBusca(busca);
  const uteis = todas.filter((p) => !VAZIAS.has(p));
  return uteis.length > 0 ? uteis : todas;
}

/** Uma letra trocada, a mais ou a menos, ou duas vizinhas invertidas. Só em palavra de 5 letras ou mais. */
export function quaseIgual(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const resto = (x: string, n: number) => x.slice(i + n);
  return (
    resto(a, 1) === resto(b, 1) ||
    resto(a, 1) === resto(b, 0) ||
    resto(a, 0) === resto(b, 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && resto(a, 2) === resto(b, 2))
  );
}

export interface TextosDoItem {
  /** O que a tela mostra como nome, no idioma dela e em português. */
  nomes: readonly string[];
  /** Descrição, grupo e sinônimos. */
  outros: readonly string[];
}

/**
 * O posto do item para a busca: menor vem primeiro, `null` não casa.
 *   0 o nome começa pelo que foi digitado; 1 está no nome; 2 todas as palavras no nome;
 *   3 todas as palavras em algum texto do item.
 */
export function postoDoItem(busca: string, textos: TextosDoItem): number | null {
  const frase = termoSemAcento(busca.trim());
  const palavras = palavrasQueValem(busca);
  if (palavras.length === 0) return null;
  const nomes = textos.nomes.map(termoSemAcento);
  if (nomes.some((n) => n.startsWith(frase))) return 0;
  if (nomes.some((n) => n.includes(frase))) return 1;
  if (nomes.some((n) => palavras.every((p) => n.includes(p)))) return 2;
  const todos = [...nomes, ...textos.outros.map(termoSemAcento)];
  return palavras.every((p) => todos.some((t) => t.includes(p))) ? 3 : null;
}

/** A segunda chance, quando nada casou: aceita um erro de digitação por palavra. */
export function casaComErro(busca: string, textos: TextosDoItem): boolean {
  const partes = [...textos.nomes, ...textos.outros].flatMap((t) => termoSemAcento(t).split(/[^a-z0-9]+/));
  return palavrasQueValem(busca).every((p) => partes.some((t) => t.includes(p) || quaseIgual(p, t)));
}
