import { describe, expect, it } from "vitest";

import { juntarRascunhos, rascunhoTemConteudo, receberTextoPronto, type RascunhoDoComposer } from "./rascunho-do-composer";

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

describe("texto pronto que chega com a conversa aberta", () => {
  it("campo vazio, ou com o texto pronto anterior intocado: fica só o novo", () => {
    expect(receberTextoPronto("novo", null, null)).toBeNull();
    expect(receberTextoPronto("novo", ({ ...base, sugestaoUsada: true }), "velho")).toBeNull();
    expect(receberTextoPronto("novo", ({ ...base, texto: "velho" }), "velho")).toBeNull();
  });
  it("o que a pessoa escreveu fica depois do texto pronto", () => {
    expect(receberTextoPronto("novo", ({ ...base, texto: "Bom dia!", sugestaoUsada: true }), "velho")).toMatchObject({ texto: "novo\nBom dia!", modo: "reply", sugestaoUsada: false });
  });
  it("nota interna continua nota: nunca vira mensagem ao cliente", () => {
    expect(receberTextoPronto("novo", ({ ...base, texto: "segredo", modo: "note" }), null)?.modo).toBe("note");
  });
});
