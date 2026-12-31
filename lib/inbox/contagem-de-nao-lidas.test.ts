import { describe, expect, it } from "vitest";

import { CONTAGEM_PADRAO, contagemDeNaoLidasSchema, lerContagemDeNaoLidas, somarNaoLidas } from "./contagem-de-nao-lidas";

const linha = (n: number, extra: object = {}) => ({
  is_group: false,
  unread_count_for_assignee: n,
  categoria_do_contato: "cliente",
  status: "open",
  ...extra,
});
const linhas = [
  linha(1),
  linha(10, { is_group: true }),
  linha(100, { categoria_do_contato: "fornecedor" }),
  linha(1000, { categoria_do_contato: "equipe" }),
  linha(10000, { categoria_do_contato: "spam" }),
  linha(100000, { status: "archived" }),
];

describe("o que conta no número vermelho", () => {
  it("sem escolha, conta o que sempre contou: tudo, menos spam", () => {
    expect(somarNaoLidas(linhas, CONTAGEM_PADRAO)).toEqual({ total: 101111, grupos: 10, conversas: 5 });
  });

  it("cada item desmarcado sai da soma, e só ele", () => {
    const sem = (k: keyof typeof CONTAGEM_PADRAO) => somarNaoLidas(linhas, { ...CONTAGEM_PADRAO, [k]: false }).total;
    expect(sem("clientes")).toBe(1110);
    expect(sem("grupos")).toBe(101101);
    expect(sem("fornecedores")).toBe(101011);
    expect(sem("equipe")).toBe(100111);
    expect(sem("encerradas")).toBe(1111);
    expect(somarNaoLidas(linhas, { ...CONTAGEM_PADRAO, spam: true }).total).toBe(111111);
  });

  it("grupo marcado como spam é spam; grupo de fornecedor é grupo", () => {
    const grupo = (categoria_do_contato: string) => [linha(5, { is_group: true, categoria_do_contato })];
    expect(somarNaoLidas(grupo("spam"), CONTAGEM_PADRAO).total).toBe(0);
    expect(somarNaoLidas(grupo("fornecedor"), { ...CONTAGEM_PADRAO, fornecedores: false }).total).toBe(5);
  });

  it("a leitura tolera lixo e campo que falta; a gravação não", () => {
    expect(lerContagemDeNaoLidas(undefined)).toEqual(CONTAGEM_PADRAO);
    expect(lerContagemDeNaoLidas({ contagem_de_nao_lidas: { grupos: false, spam: "sim" } })).toEqual({ ...CONTAGEM_PADRAO, grupos: false });
    expect(contagemDeNaoLidasSchema.safeParse({ grupos: false }).success).toBe(false);
  });
});
