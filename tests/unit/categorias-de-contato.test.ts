import { describe, expect, it } from "vitest";

import {
  CATEGORIAS,
  CATEGORIAS_DE_PARCEIROS,
  CATEGORIAS_FORA_DA_FILA,
  CORES_PADRAO,
  categoriaDoTermo,
  coresDaOrganizacao,
} from "@/lib/contacts/categorias";
import { CONTACT_TIPOS } from "@/lib/schemas/contacts";

/**
 * Categorias de contato (docs/specs/categorias-de-contato.md).
 *
 * A lista é UMA: o schema do contato, o CHECK do banco (migration 9631) e a
 * tela leem `CATEGORIAS`. Uma palavra a mais de um lado só seria `23514` na
 * gravação.
 */
describe("categorias de contato", () => {
  it("são as quatro do desenho, e o schema do contato usa a mesma lista", () => {
    expect([...CATEGORIAS]).toEqual(["cliente", "fornecedor", "spam", "equipe"]);
    expect([...CONTACT_TIPOS]).toEqual([...CATEGORIAS]);
  });

  it("Parceiros junta equipe e fornecedor; a Fila perde as três", () => {
    expect([...CATEGORIAS_DE_PARCEIROS]).toEqual(["equipe", "fornecedor"]);
    expect([...CATEGORIAS_FORA_DA_FILA].sort()).toEqual(["equipe", "fornecedor", "spam"]);
  });

  it.each([
    ["spam", "spam"],
    ["SPAM", "spam"],
    ["fornecedor", "fornecedor"],
    ["Fornecedores", "fornecedor"],
    ["parceiro", "equipe"],
    ["parceiros", "equipe"],
    ["equipe", "equipe"],
    ["  Équipe ", "equipe"],
  ])("o termo %j casa a categoria %s", (termo, categoria) => {
    expect(categoriaDoTermo(termo)).toBe(categoria);
  });

  // "cliente" fica de fora: casaria quase a caixa inteira e engoliria a busca por
  // nome de quem se chama "Cliente ...".
  it.each(["cliente", "cliente joão", "spa", "fornecedor de gás", "", "Maria"])(
    "o termo %j não é categoria (busca normal)",
    (termo) => {
      expect(categoriaDoTermo(termo)).toBeNull();
    },
  );

  it("sem configuração, as cores são as padrão", () => {
    expect(coresDaOrganizacao(undefined)).toEqual(CORES_PADRAO);
    expect(coresDaOrganizacao({})).toEqual(CORES_PADRAO);
  });

  it("aceita só #RRGGBB; o resto cai no padrão", () => {
    const cores = coresDaOrganizacao({
      crm: { cores_das_categorias: { spam: "red", equipe: "#12", fornecedor: "#00ff00" } },
    });
    expect(cores.spam).toBe(CORES_PADRAO.spam);
    expect(cores.equipe).toBe(CORES_PADRAO.equipe);
    expect(cores.fornecedor).toBe("#00FF00");
  });
});
