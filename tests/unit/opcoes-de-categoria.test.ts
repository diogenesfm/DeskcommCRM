import { describe, expect, it } from "vitest";

import { opcoesDeCategoria } from "@/lib/contacts/opcoes-de-categoria";

/**
 * O QUE O MENU DA CONVERSA OFERECE PARA A CATEGORIA DO CONTATO
 * (docs/specs/categorias-de-contato.md). Sempre as outras três categorias;
 * a atual não aparece. No spam, o caminho para fornecedor vem PRIMEIRO e com
 * nome próprio — é o "SPAM pode se tornar Fornecedor" do pedido do dono.
 */
describe("opcoesDeCategoria", () => {
  it("cliente: oferece marcar como spam, equipe e fornecedor", () => {
    expect(opcoesDeCategoria("cliente").map((o) => o.categoria)).toEqual(["spam", "equipe", "fornecedor"]);
  });

  it("spam: fornecedor primeiro, com o rótulo do resgate; depois voltar a cliente e equipe", () => {
    const opcoes = opcoesDeCategoria("spam");
    expect(opcoes.map((o) => o.categoria)).toEqual(["fornecedor", "cliente", "equipe"]);
    expect(opcoes[0]?.rotulo).toBe("Não é spam: é fornecedor");
    expect(opcoes[1]?.rotulo).toBe("Não é spam: é cliente");
  });

  it("fornecedor e equipe: voltar a cliente vem primeiro, e a atual não aparece", () => {
    expect(opcoesDeCategoria("fornecedor").map((o) => o.categoria)).toEqual(["cliente", "equipe", "spam"]);
    expect(opcoesDeCategoria("equipe").map((o) => o.categoria)).toEqual(["cliente", "fornecedor", "spam"]);
  });

  it("valor desconhecido ou ausente vale como cliente", () => {
    expect(opcoesDeCategoria(null).map((o) => o.categoria)).toEqual(["spam", "equipe", "fornecedor"]);
    expect(opcoesDeCategoria("transportadora").map((o) => o.categoria)).toEqual(["spam", "equipe", "fornecedor"]);
  });
});
