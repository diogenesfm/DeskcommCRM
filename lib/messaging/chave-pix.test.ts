import { describe, expect, it } from "vitest";

import { chavePixEntradaSchema, lerChavePix, mensagensDaChavePix, normalizarChave } from "./chave-pix";

describe("chave Pix", () => {
  it("aceita cada tipo e devolve na forma do banco", () => {
    expect(normalizarChave("cnpj", "11.222.333/0001-81")).toBe("11222333000181");
    expect(normalizarChave("cpf", "529.982.247-25")).toBe("52998224725");
    expect(normalizarChave("email", "Pix@Empresa.com.br")).toBe("pix@empresa.com.br");
    expect(normalizarChave("telefone", "(71) 99999-0000")).toBe("+5571999990000");
    expect(normalizarChave("telefone", "+55 71 99999-0000")).toBe("+5571999990000");
    expect(normalizarChave("aleatoria", "123E4567-E89B-42D3-A456-426614174000")).toBe("123e4567-e89b-42d3-a456-426614174000");
  });

  it("recusa chave que não é do tipo: dígito errado manda dinheiro para outro lugar", () => {
    expect(normalizarChave("cnpj", "11.222.333/0001-82")).toBeNull();
    expect(normalizarChave("cnpj", "529.982.247-25")).toBeNull();
    expect(normalizarChave("cpf", "529.982.247-26")).toBeNull();
    expect(normalizarChave("telefone", "9999")).toBeNull();
    expect(normalizarChave("aleatoria", "abc")).toBeNull();
    expect(chavePixEntradaSchema.safeParse({ tipo: "email", chave: "x", titular: "Empresa" }).success).toBe(false);
  });

  it("a segunda mensagem é só a chave", () => {
    const [dados, chave] = mensagensDaChavePix({ tipo: "cnpj", chave: "11222333000181", titular: "EMPRESA LTDA" });
    expect(dados).toContain("EMPRESA LTDA\n11.222.333/0001-81");
    expect(chave).toBe("11222333000181");
  });

  it("configuração ausente ou torta é sem chave", () => {
    for (const s of [null, {}, { chave_pix: null }, { chave_pix: { tipo: "cnpj", chave: "1", titular: "X" } }]) {
      expect(lerChavePix(s)).toBeNull();
    }
  });
});
