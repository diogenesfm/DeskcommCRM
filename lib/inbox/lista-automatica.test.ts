import { describe, expect, it } from "vitest";

import { continuarLista } from "./lista-automatica";

/** `|` marca o cursor; dois marcam a seleção. */
function em(marcado: string) {
  const inicio = marcado.indexOf("|");
  const semPrimeiro = marcado.replace("|", "");
  const segundo = semPrimeiro.indexOf("|");
  return { texto: semPrimeiro.replace("|", ""), inicio, fim: segundo === -1 ? inicio : segundo };
}
function quebrar(marcado: string): string | null {
  const r = continuarLista(em(marcado));
  if (!r) return null;
  expect(r.inicio).toBe(r.fim);
  return `${r.texto.slice(0, r.inicio)}|${r.texto.slice(r.inicio)}`;
}

describe("continuarLista", () => {
  it.each([
    ["numera o próximo", "1. café|", "1. café\n2. |"],
    ["segue do número que a pessoa escreveu", "Itens:\n9. nove|", "Itens:\n9. nove\n10. |"],
    ["tópico com traço", "- café|", "- café\n- |"],
    ["tópico com asterisco", "* café|", "* café\n* |"],
    ["mantém o recuo", "  - café|", "  - café\n  - |"],
    ["divide o item no cursor", "1. ca|fé", "1. ca\n2. |fé"],
    ["troca a seleção", "1. ca|f|é", "1. ca\n2. |é"],
    ["renumera os de baixo", "1. a|\n2. b\n3. c\nfim", "1. a\n2. |\n3. b\n4. c\nfim"],
    ["não mexe em número que não segue a conta", "1. a|\n7. b", "1. a\n2. |\n7. b"],
    ["item vazio encerra a lista", "1. a\n2. |", "1. a\n|"],
    ["tópico vazio encerra a lista", "- |", "|"],
    ["item vazio no meio preserva o resto", "1. a\n2. |\nfim", "1. a\n|\nfim"],
  ])("%s", (_nome, entrada, saida) => {
    expect(quebrar(entrada)).toBe(saida);
  });

  it.each([
    ["texto comum", "olá|"],
    ["texto vazio", "|"],
    ["sem espaço depois do ponto", "1.café|"],
    ["negrito não é tópico", "*oi* tudo|"],
    ["ano no começo da linha", "2026. foi bom|"],
    ["cursor antes do marcador", "|1. café"],
    ["cursor no começo do texto, com linha vazia antes da lista", "|\n1. café"],
    ["linha comum depois da lista", "1. a\nolá|"],
  ])("não é lista: %s", (_nome, entrada) => {
    expect(quebrar(entrada)).toBeNull();
  });
});
