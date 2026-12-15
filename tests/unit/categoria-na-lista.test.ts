import { describe, expect, it } from "vitest";

import {
  aplicarFiltroDeCategoria,
  condicaoDeBuscaPorCategoria,
  filtroDeCategoria,
} from "@/lib/inbox/categoria-na-lista";

/**
 * A CATEGORIA NA LISTA E NAS CONTAGENS (docs/specs/categorias-de-contato.md).
 *
 * Uma régua só, usada pela lista (`_handler.ts`) e pelas contagens
 * (`counts/route.ts`): badge que conta o que a aba não mostra manda o atendente
 * procurar trabalho que não existe.
 */
describe("filtroDeCategoria", () => {
  it("sem pedido: spam fica fora de toda aba de trabalho", () => {
    expect(filtroDeCategoria({ fila: false })).toEqual({ modo: "sem", categorias: ["spam"] });
  });

  it("na Fila saem também equipe e fornecedor (vão para Parceiros)", () => {
    expect(filtroDeCategoria({ fila: true })).toEqual({
      modo: "sem",
      categorias: ["spam", "equipe", "fornecedor"],
    });
  });

  it("pedindo categorias (aba Spam, aba Parceiros, filtro): só elas, e a Fila não interfere", () => {
    expect(filtroDeCategoria({ fila: true, categorias: ["equipe", "fornecedor"] })).toEqual({
      modo: "so",
      categorias: ["equipe", "fornecedor"],
    });
    expect(filtroDeCategoria({ fila: false, categorias: ["spam"] })).toEqual({
      modo: "so",
      categorias: ["spam"],
    });
  });

  it("a busca por 'spam' fora da aba Spam libera o spam", () => {
    expect(filtroDeCategoria({ fila: false, termo: "spam" })).toBeNull();
  });

  it("a busca por nome continua sem spam", () => {
    expect(filtroDeCategoria({ fila: false, termo: "Maria" })).toEqual({
      modo: "sem",
      categorias: ["spam"],
    });
  });
});

describe("condicaoDeBuscaPorCategoria", () => {
  it("termo que é categoria vira condição do `or` da busca", () => {
    expect(condicaoDeBuscaPorCategoria("Fornecedores")).toBe("categoria_do_contato.eq.fornecedor");
    expect(condicaoDeBuscaPorCategoria("parceiros")).toBe("categoria_do_contato.eq.equipe");
  });

  it("termo comum não acrescenta nada", () => {
    expect(condicaoDeBuscaPorCategoria("Maria")).toBeNull();
  });
});

describe("aplicarFiltroDeCategoria", () => {
  function consultaFalsa() {
    const chamadas: unknown[][] = [];
    const q = {
      in: (...args: unknown[]) => {
        chamadas.push(["in", ...args]);
        return q;
      },
      not: (...args: unknown[]) => {
        chamadas.push(["not", ...args]);
        return q;
      },
    };
    return { q, chamadas };
  }

  it("'so' vira `in`; 'sem' vira `not in`; nulo não mexe", () => {
    const a = consultaFalsa();
    aplicarFiltroDeCategoria(a.q, { modo: "so", categorias: ["spam"] });
    expect(a.chamadas).toEqual([["in", "categoria_do_contato", ["spam"]]]);

    const b = consultaFalsa();
    aplicarFiltroDeCategoria(b.q, { modo: "sem", categorias: ["spam", "equipe"] });
    expect(b.chamadas).toEqual([["not", "categoria_do_contato", "in", "(spam,equipe)"]]);

    const c = consultaFalsa();
    aplicarFiltroDeCategoria(c.q, null);
    expect(c.chamadas).toEqual([]);
  });
});

describe("a lista e as contagens usam a MESMA régua (cerca de fonte)", () => {
  // Sabotagem: tirar a chamada de um dos dois arquivos faz o badge contar o que
  // a aba não mostra (ou o contrário).
  it("_handler.ts e counts/route.ts aplicam `filtroDeCategoria`", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const raiz = join(__dirname, "..", "..");
    const lista = readFileSync(join(raiz, "app/api/v1/conversations/_handler.ts"), "utf8");
    const contagens = readFileSync(join(raiz, "app/api/v1/conversations/counts/route.ts"), "utf8");
    expect(lista).toMatch(/aplicarFiltroDeCategoria\(\s*query,\s*filtroDeCategoria\(\{ categorias: q\.categoria, fila: isQueue, termo: q\.search \}\)/);
    expect(lista).toContain("condicaoDeBuscaPorCategoria(q.search)");
    expect(contagens).toContain("q = aplicarFiltroDeCategoria(q, categoria);");
    expect(contagens).toContain("countExact(auxiliares, undefined, NA_FILA)");
  });
});
