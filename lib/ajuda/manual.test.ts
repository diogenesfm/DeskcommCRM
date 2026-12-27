import { describe, expect, it } from "vitest";

import { buscarNoManual, lerPaginaDoManual, podeLerDoManual, semMarcacao, trechoDoManual } from "./manual";

const linhas = [
  { arquivo: "8 Administração da plataforma", pagina: "Users (Admin)", secao: "Senha", texto: "x", ordem_secao: 1 },
  { arquivo: "1 Atendimento", pagina: "Inbox", secao: "2. Abas", texto: "Clique em **Fila** e veja [[Radar|o Radar]].", ordem_secao: 2 },
];
function banco() {
  const consulta: Record<string, unknown> = {};
  for (const m of ["select", "in", "eq", "order"]) consulta[m] = () => consulta;
  consulta.limit = async () => ({ data: linhas, error: null });
  return { rpc: async () => ({ data: linhas, error: null }), from: () => consulta } as never;
}

describe("manual dentro do CRM", () => {
  it("só quem administra a plataforma lê a parte dela", async () => {
    expect((await buscarNoManual(banco(), "fila", false)).map((a) => a.pagina)).toEqual(["Inbox"]);
    expect(await buscarNoManual(banco(), "fila", true)).toHaveLength(2);
    expect((await lerPaginaDoManual(banco(), "Inbox", false)).map((s) => s.secao)).toEqual(["2. Abas"]);
    expect(podeLerDoManual("Situação", true)).toBe(false);
  });

  it("o achado leva à seção certa e mostra o trecho sem marcação", async () => {
    const [achado] = await buscarNoManual(banco(), "fila", false);
    expect(achado).toEqual({ pagina: "Inbox", secao: "2. Abas", ordem: 2, trecho: "Clique em Fila e veja o Radar." });
  });

  it("o trecho começa perto da palavra buscada, mesmo sem acento", () => {
    const texto = `${"a ".repeat(200)}Férias coletivas da equipe`;
    expect(trechoDoManual(texto, "ferias")).toContain("Férias coletivas");
    expect(semMarcacao("| A | B |\n|---|---|\n- item")).toBe("A B item");
  });
});
