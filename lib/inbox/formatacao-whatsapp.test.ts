// @vitest-environment node
import { describe, expect, it } from "vitest";

import { alternarLinhas, alternarMarca, inserirNoCursor, type TextoComSelecao } from "./formatacao-whatsapp";

/** Monta a entrada marcando a seleção com colchetes: "oi [mundo]". */
function sel(marcado: string): TextoComSelecao {
  const inicio = marcado.indexOf("[");
  const fim = marcado.indexOf("]") - 1;
  return { texto: marcado.replace("[", "").replace("]", ""), inicio, fim };
}

/** Desenha a saída com a seleção entre colchetes, para o teste ler como a tela. */
function ver(r: TextoComSelecao): string {
  return r.texto.slice(0, r.inicio) + "[" + r.texto.slice(r.inicio, r.fim) + "]" + r.texto.slice(r.fim);
}

describe("alternarMarca", () => {
  it("envolve a seleção", () => {
    expect(ver(alternarMarca(sel("oi [mundo] bom"), "*"))).toBe("oi *[mundo]* bom");
    expect(ver(alternarMarca(sel("[oi]"), "_"))).toBe("_[oi]_");
    expect(ver(alternarMarca(sel("[oi]"), "~"))).toBe("~[oi]~");
    expect(ver(alternarMarca(sel("[oi]"), "```"))).toBe("```[oi]```");
  });

  it("sem seleção, insere o par com o cursor no meio", () => {
    expect(ver(alternarMarca(sel("oi []"), "*"))).toBe("oi *[]*");
  });

  it("deixa os espaços das pontas fora das marcas", () => {
    expect(ver(alternarMarca(sel("oi[ mundo ]bom"), "*"))).toBe("oi *[mundo]* bom");
  });

  it("segundo clique tira a marca, com a seleção dentro ou incluindo as marcas", () => {
    expect(ver(alternarMarca(sel("oi *[mundo]*"), "*"))).toBe("oi [mundo]");
    expect(ver(alternarMarca(sel("oi [*mundo*]"), "*"))).toBe("oi [mundo]");
  });

  it("marca diferente não tira a outra: empilha", () => {
    expect(ver(alternarMarca(sel("*[oi]*"), "_"))).toBe("*_[oi]_*");
  });
});

describe("alternarLinhas", () => {
  it("numera as linhas tocadas, pulando as vazias", () => {
    expect(alternarLinhas(sel("[a\n\nb\nc]"), "numerada").texto).toBe("1. a\n\n2. b\n3. c");
  });

  it("pega a linha inteira mesmo com o cursor no meio dela", () => {
    expect(alternarLinhas(sel("antes\nme[io]\ndepois"), "marcadores").texto).toBe("antes\n- meio\ndepois");
  });

  it("segundo clique tira o prefixo", () => {
    const uma = alternarLinhas(sel("[a\nb]"), "numerada");
    expect(alternarLinhas(uma, "numerada").texto).toBe("a\nb");
    const cit = alternarLinhas(sel("[a]"), "citacao");
    expect(cit.texto).toBe("> a");
    expect(alternarLinhas(cit, "citacao").texto).toBe("a");
  });

  it("troca marcadores por numeração sem empilhar", () => {
    expect(alternarLinhas(sel("[- a\n- b]"), "numerada").texto).toBe("1. a\n2. b");
  });

  it("seleção que acaba logo após a quebra não puxa a linha de baixo", () => {
    expect(alternarLinhas(sel("[a\n]b"), "marcadores").texto).toBe("- a\nb");
  });
});

describe("inserirNoCursor", () => {
  it("troca a seleção pelo emoji e põe o cursor depois", () => {
    expect(ver(inserirNoCursor(sel("oi [x] fim"), "😀"))).toBe("oi 😀[] fim");
  });
});
