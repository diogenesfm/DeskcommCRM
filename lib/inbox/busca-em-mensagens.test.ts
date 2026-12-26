import { describe, expect, it } from "vitest";

import { padroesDaBusca, trechoDaMensagem, valeBuscarMensagens } from "./busca-em-mensagens";

describe("busca em mensagens: o termo", () => {
  it("a maior palavra é a principal e todas viram padrão, sem acento", () => {
    expect(padroesDaBusca("Pix, orçamento")).toEqual({
      principal: "%orcamento%",
      padroes: ["%pix%", "%orcamento%"],
    });
  });

  it("curinga digitado é texto", () => {
    expect(padroesDaBusca("100%_\\")?.principal).toBe("%100\\%\\_\\\\%");
  });

  it("termo vazio, só separador ou de uma letra não vai ao banco", () => {
    for (const termo of ["", " , ;", "a", "a b"]) {
      expect(valeBuscarMensagens(termo), termo).toBe(false);
      expect(padroesDaBusca(termo), termo).toBeNull();
    }
  });
});

describe("busca em mensagens: a prévia", () => {
  it("destaca a palavra com a grafia da mensagem", () => {
    expect(trechoDaMensagem("Pode mandar o Orçamento?", "orcamento")).toEqual({
      antes: "Pode mandar o ",
      achado: "Orçamento",
      depois: "?",
    });
  });

  it("corta o texto longo dos dois lados, com reticências", () => {
    const t = trechoDaMensagem(`${"x ".repeat(100)}boleto ${"y ".repeat(200)}`, "boleto");
    expect(t.achado).toBe("boleto");
    expect(t.antes.startsWith("…")).toBe(true);
    expect(t.depois.endsWith("…")).toBe(true);
    expect((t.antes + t.achado + t.depois).length).toBeLessThan(130);
  });

  it("letra que cresce ao perder o acento e emoji não deslocam o destaque", () => {
    expect(trechoDaMensagem("Straße 😀 boleto pago", "boleto").achado).toBe("boleto");
  });

  it("com várias palavras, começa pela que aparece primeiro", () => {
    expect(trechoDaMensagem("pix ou boleto", "boleto pix").achado).toBe("pix");
  });
});
