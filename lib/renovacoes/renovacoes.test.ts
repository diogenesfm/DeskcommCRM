import { describe, expect, it } from "vitest";

import { chavesDasLinhas } from "./banco";
import { cabeNoFiltro, montarLista, textoDoConvite, type Renovacao } from "./lista";
import { lerData, lerPlanilha, lerPrazoEmMeses, lerValor, somarMeses } from "./planilha";

const CHAVE = "AAAAA-BBBBB-CCCCC-DDDDD";
const TITULOS = ["Nome", "Número", "Data da compra", "Qnt", "Valor", "Produto", "Chave", "e-mail", "Revendor", "Equipamento", "Qnt"].join("\t");
const linha = (...c: string[]) => c.join("\t");

describe("planilha de renovações", () => {
  it("lê as vendas, calcula o vencimento e nunca traz a chave de licença", () => {
    const lida = lerPlanilha(
      [
        TITULOS,
        linha("JANEIRO"),
        linha("Ana Souza", "(62) 98189-0001", "15/01/2025", "2", "R$1.175,00", "Antivírus X - 2+ anos", CHAVE, "Ana@Exemplo.com", "Loja", `Notebook ${CHAVE}`, "9"),
        "",
        linha("Bia", "", "10/02/2025", "", "", "Antivírus Y", CHAVE),
        linha("Caio", "", "31/02/2025", "1", "", "Antivírus Y", CHAVE),
      ].join("\r\n"),
    )!;
    expect(JSON.stringify(lida)).not.toContain("AAAAA");
    expect(lida.linhas[0]).toMatchObject({
      nome: "Ana Souza", telefone: "+5562981890001", email: "ana@exemplo.com", quantidade: 2, valor_centavos: 117500,
      comprado_em: "2025-01-15", vence_em: "2027-01-15", prazo_estimado: false, equipamento: "Notebook [chave removida]",
    });
    expect(lida.linhas[1]).toMatchObject({ telefone: null, quantidade: 1, vence_em: "2026-02-10", prazo_estimado: true });
    expect(lida.fora).toEqual([{ linha: 6, motivo: "sem_data" }]);
  });

  it("aceita CSV com ponto e vírgula, aspas e a coluna «Vence em»", () => {
    const lida = lerPlanilha('Nome;Produto;Data da compra;Vence em\n"Silva; Ana";X;01/03/2026;01/03/2029')!;
    expect(lida.linhas[0]).toMatchObject({ nome: "Silva; Ana", vence_em: "2029-03-01", prazo_estimado: false });
    expect(lerPlanilha("a;b\n1;2")).toBeNull();
  });

  it("datas, valores e prazos", () => {
    expect([lerData("5/3/26"), lerData("2026-02-30"), lerData("ontem")]).toEqual(["2026-03-05", null, null]);
    expect([lerValor("R$ 175,00"), lerValor("1.175"), lerValor("1175.5"), lerValor("-")]).toEqual([17500, 117500, 117550, null]);
    expect([lerPrazoEmMeses("X - 1 PC - 2 anos"), lerPrazoEmMeses("X 18 meses"), lerPrazoEmMeses("X 2025")]).toEqual([24, 18, null]);
    expect([somarMeses("2024-02-29", 12), somarMeses("2025-01-31", 1), somarMeses("2025-12-15", 24)]).toEqual(["2025-02-28", "2025-02-28", "2027-12-15"]);
  });

  it("a mesma planilha dá as mesmas chaves; duas vendas iguais são duas", () => {
    const { linhas } = lerPlanilha([TITULOS, linha("Ana", "", "15/01/2025", "1", "", "X"), linha("Ana", "", "15/01/2025", "1", "", "X")].join("\n"))!;
    const [a, b] = chavesDasLinhas(linhas);
    expect(a).not.toBe(b);
    expect(chavesDasLinhas(linhas)).toEqual([a, b]);
  });
});

const venda = (extra: Partial<Renovacao>): Renovacao => ({
  id: "1", contact_id: null, nome: "ANA SOUZA", telefone: "+5562981890001", email: null, produto: "Antivírus X", quantidade: 1, valor_centavos: null,
  comprado_em: "2025-01-10", vence_em: "2026-01-10", prazo_estimado: false, vendedor: null, equipamento: null, observacao: null, situacao: "ativa", preparada_em: null, ...extra,
});

describe("lista de renovações", () => {
  it("separa vencidas, próximas e encerradas", () => {
    const [vencida, perto, renovada] = montarLista(
      [venda({}), venda({ id: "2", telefone: null, vence_em: "2026-02-01" }), venda({ id: "3", telefone: null, situacao: "renovada" })],
      "2026-01-20",
    );
    expect(cabeNoFiltro(vencida!, "vencidas")).toBe(true);
    expect(perto!.dias).toBe(12);
    expect([cabeNoFiltro(perto!, "30"), cabeNoFiltro(perto!, "sem_telefone"), cabeNoFiltro(perto!, "vencidas")]).toEqual([true, true, false]);
    expect([cabeNoFiltro(renovada!, "vencidas"), cabeNoFiltro(renovada!, "encerradas")]).toEqual([false, true]);
  });

  it("quem comprou de novo perto do vencimento sai da cobrança, mesmo sem o nono dígito", () => {
    const [antiga, nova] = montarLista([venda({}), venda({ id: "2", telefone: "+556281890001", comprado_em: "2026-01-05", vence_em: "2027-01-05" })], "2026-01-20");
    expect(antiga!.comprou_de_novo_em).toBe("2026-01-05");
    expect(cabeNoFiltro(antiga!, "vencidas")).toBe(false);
    expect(nova!.comprou_de_novo_em).toBeNull();
  });

  it("compra de outra máquina no meio do prazo não conta como renovação", () => {
    const [antiga] = montarLista([venda({}), venda({ id: "2", comprado_em: "2025-05-01", vence_em: "2026-05-01" })], "2026-01-20");
    expect(antiga!.comprou_de_novo_em).toBeNull();
  });

  it("o convite usa o primeiro nome e a data certa", () => {
    expect(textoDoConvite(venda({}), "2026-01-20")).toContain("Olá, Ana! Tudo bem?\n\nSua licença do Antivírus X venceu em 10/01/2026.");
    expect(textoDoConvite(venda({}), "2026-01-10")).toContain("vence hoje");
  });
});
