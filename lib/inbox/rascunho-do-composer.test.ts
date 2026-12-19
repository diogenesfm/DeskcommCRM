import { describe, expect, it } from "vitest";

import { juntarRascunhos, rascunhoTemConteudo, type RascunhoDoComposer } from "./rascunho-do-composer";

const base: RascunhoDoComposer = {
  texto: "", arquivos: [], legenda: null, modo: "reply", modoDosArquivos: "reply", mencoes: [], cursor: 0, sugestaoUsada: false,
};

describe("juntarRascunhos", () => {
  it("sem nada escrito agora, devolve o que não saiu", () => {
    const devolvido = { ...base, texto: "não saiu" };
    expect(juntarRascunhos(devolvido, null)).toBe(devolvido);
    expect(juntarRascunhos(devolvido, base)).toBe(devolvido);
  });

  it("guarda os dois textos, o que não saiu primeiro", () => {
    expect(juntarRascunhos({ ...base, texto: "um" }, { ...base, texto: "dois" })).toMatchObject({ texto: "um\ndois", cursor: 7 });
  });

  it("nota interna misturada com resposta vira nota: texto interno não vai ao cliente", () => {
    expect(juntarRascunhos({ ...base, texto: "interno", modo: "note" }, { ...base, texto: "oi" }).modo).toBe("note");
    expect(juntarRascunhos({ ...base, texto: "oi" }, { ...base, texto: "interno", modo: "note" }).modo).toBe("note");
  });
});

describe("rascunhoTemConteudo", () => {
  it("vazio não conta; texto, nota ou sugestão usada contam", () => {
    expect(rascunhoTemConteudo(base)).toBe(false);
    expect(rascunhoTemConteudo({ ...base, texto: "a" })).toBe(true);
    expect(rascunhoTemConteudo({ ...base, modo: "note" })).toBe(true);
    expect(rascunhoTemConteudo({ ...base, sugestaoUsada: true })).toBe(true);
  });
});
