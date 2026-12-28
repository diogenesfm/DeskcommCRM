import { describe, expect, it } from "vitest";

import { proximoDiaUtil } from "@/components/programas/ProgramasDaConversa";
import { pedidoSchema, programaSchema } from "./esquema";
import { chaveDoPrograma, procurarProgramas, textoDaSolicitacao, textoDoDisponivel, textoDoNaoConseguimos, type DadosDoPrograma } from "./lista";
import { lerPlanilhaDeProgramas, lerSite } from "./planilha";

const MODELO =
  "\uFEFFPrograma;Versões que instalamos;Windows ou Mac;Site oficial do instalador;Tipo de licença (paga, teste, estudante ou gratuita);Requisitos do computador;Instala remoto?;Valor da instalação;Observações\r\n";
const p = (nome: string, versoes: string | null = null): DadosDoPrograma => ({ nome, versoes, sistema: null, site: null, licenca: null, requisitos: null, remoto: null, valor: null, observacoes: null });
const pedido = { programa: "Revit", versao: null, sistema: null, uso: null, tem_licenca: null, precisa_ate: null, responder_ate: "2026-12-29" } as const;

describe("planilha de programas", () => {
  it("lê o modelo, com valor em texto, e recusa site que não é da web", () => {
    const lida = lerPlanilhaDeProgramas(
      `${MODELO}AutoCAD;até 2021;Windows e Mac;www.autodesk.com/br;paga;8 GB;Sim;"R$ 55; à vista";\r\n;;;;;;;;\r\nLumion;;PC;javascript:alert(1);;;não;R$ 105;só com placa de vídeo\r\n`,
    )!;
    expect(lida.linhas).toHaveLength(2);
    expect(lida.linhas[0]).toEqual({ nome: "AutoCAD", versoes: "até 2021", sistema: "ambos", site: "https://www.autodesk.com/br", licenca: "paga", requisitos: "8 GB", remoto: true, valor: "R$ 55; à vista", observacoes: null });
    expect(lida.linhas[1]).toMatchObject({ sistema: "windows", site: null, remoto: false, valor: "R$ 105" });
    expect(lida.sites_recusados).toBe(1);
  });

  it("sem linha de títulos, não importa nada", () => {
    expect(lerPlanilhaDeProgramas("AutoCAD;2021\nRevit;2022")).toBeNull();
    expect(lerPlanilhaDeProgramas("Programas da empresa\nAutoCAD")).toBeNull();
  });

  it("site: só http e https", () => {
    for (const ruim of ["data:text/html,x", "javascript:alert(1)", "sem site", "ftp://a.com", ""]) expect(lerSite(ruim)).toBeNull();
    expect(programaSchema.safeParse({ nome: "X", site: "javascript:alert(1)" }).success).toBe(false);
  });
});

describe("lista", () => {
  it("a chave ignora acento e caixa e separa versões", () => {
    expect(chaveDoPrograma(" AutoCÁD ", "2021")).toBe(chaveDoPrograma("autocad", " 2021"));
    expect(chaveDoPrograma("AutoCAD", "2021")).not.toBe(chaveDoPrograma("AutoCAD", "2022"));
  });
  it("a busca junta palavras do nome e da versão, sem acento", () => {
    const lista = [p("SketchUp Pro", "2023"), p("Revit", "2022 a 2027")];
    expect(procurarProgramas(lista, "revít 2022").map((x) => x.nome)).toEqual(["Revit"]);
    expect(procurarProgramas(lista, "photoshop")).toEqual([]);
  });
});

describe("mensagens", () => {
  it("a solicitação pergunta só o que falta e diz quando volta a falar", () => {
    expect(textoDaSolicitacao("Ana Souza", pedido)).toBe(
      "Ana, ainda não temos o Revit na nossa lista de instalação, mas pedi para a equipe verificar. Qual é a versão? O seu computador é Windows ou Mac? Você já tem a licença? Até quando você precisa? Volto a falar com você até 29/12/2026 para dizer se conseguimos.",
    );
    expect(textoDaSolicitacao(null, { ...pedido, versao: "2027", sistema: "windows", tem_licenca: false, precisa_ate: "2026-12-30" })).toBe(
      "Ainda não temos o Revit na nossa lista de instalação, mas pedi para a equipe verificar. Volto a falar com você até 29/12/2026 para dizer se conseguimos.",
    );
  });
  it("disponível: com valor, ou dizendo que vai confirmar", () => {
    expect(textoDoDisponivel("Ana", { nome: "Revit", versoes: "2027", valor: "R$ 160" }, true)).toBe(
      "Ana, verificamos e já podemos instalar o Revit, versão 2027. O valor da instalação é R$ 160, com a sua licença. Qual é o melhor horário para você?",
    );
    expect(textoDoDisponivel("Ana", p("Revit"))).toContain("já confirmo o valor com você");
  });
  it("não conseguimos: motivo sem ponto dobrado, alternativa só se houver", () => {
    expect(textoDoNaoConseguimos("Ana", "X", "o fabricante parou.", null)).toBe("Ana, verificamos o X e, por enquanto, não conseguimos instalar, porque o fabricante parou.");
    expect(textoDoNaoConseguimos("Ana", "X", "não roda", "Y")).toContain("Uma opção que pode atender é o Y.");
  });
});

it("sexta sugere segunda, e data inexistente é recusada", () => {
  expect(proximoDiaUtil("2027-01-01")).toBe("2027-01-04");
  expect(pedidoSchema.safeParse({ programa: "Revit", responder_ate: "2026-02-31" }).success).toBe(false);
});
