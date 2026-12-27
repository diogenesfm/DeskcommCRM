import { describe, expect, it } from "vitest";

import { empresaDoArquivo } from "@/lib/contacts/csv";

import { mensagemDoErroDeTexto, termoDeOutraEmpresa, termoRecusadoPeloBanco, termosDaOrganizacao, termosSchema } from "./termos";

describe("termos de outras empresas", () => {
  it("acha o termo sem depender de acento nem de maiúscula", () => {
    expect(termoDeOutraEmpresa("Fale com a PADARIA SAO JOAO hoje", ["Padaria São João"])).toBe("Padaria São João");
    expect(termoDeOutraEmpresa("Bom dia", ["Padaria São João"])).toBeNull();
    expect(termoDeOutraEmpresa("qualquer texto", [])).toBeNull();
  });

  it("lista ausente ou estragada vira vazia; termo curto não entra", () => {
    expect(termosDaOrganizacao(null)).toEqual([]);
    expect(termosDaOrganizacao({ crm: { termos_de_outras_empresas: "x" } })).toEqual([]);
    expect(termosDaOrganizacao({ crm: { termos_de_outras_empresas: ["ab", 3, " Sol Nascente "] } })).toEqual(["Sol Nascente"]);
    expect(termosSchema.safeParse(["ab"]).success).toBe(false);
    expect(termosSchema.parse(["Pão", "pao", "Sol"])).toEqual(["Pão", "Sol"]);
  });

  it("só traduz o erro do gatilho", () => {
    expect(termoRecusadoPeloBanco({ code: "23505", details: "x" })).toBeNull();
    expect(termoRecusadoPeloBanco({ code: "OE001", details: "Sol" })).toBe("Sol");
    expect(mensagemDoErroDeTexto({ code: "OE001", details: "Sol", message: "texto_de_outra_empresa" })).toContain("Sol");
    expect(mensagemDoErroDeTexto({ code: "1", message: "outro" })).toBe("outro");
  });
});

describe("o dono do arquivo de contatos", () => {
  it("recusa o de outra empresa e aceita o próprio, o vazio e a planilha comum", () => {
    expect(empresaDoArquivo([["name", "empresa_do_crm"], ["Ana", "Padaria"], ["Bia", "Oficina"]], "PADARIA")).toBe("Oficina");
    expect(empresaDoArquivo([["name", "empresa_do_crm"], ["Ana", "Padaria"], ["Bia", ""]], "padaria")).toBeNull();
    expect(empresaDoArquivo([["name", "empresa"], ["Ana", "Oficina"]], "Padaria")).toBeNull();
  });
});
