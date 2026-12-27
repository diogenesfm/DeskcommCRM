import { describe, expect, it } from "vitest";

import { NAV_CATALOG } from "./catalogo";
import { casaComErro, postoDoItem, quaseIgual } from "./casar-na-paleta";
import { FUNCOES, funcoesVisiveis } from "./funcoes";

const textos = (f: (typeof FUNCOES)[number]) => ({ nomes: [f.nome], outros: [f.onde, f.termos ?? ""] });
const achar = (busca: string) =>
  FUNCOES.map((f) => ({ f, p: postoDoItem(busca, textos(f)) }))
    .filter((x) => x.p !== null)
    .sort((a, b) => a.p! - b.p!)
    .map((x) => x.f.nome);

describe("busca de funções", () => {
  it.each([
    ["bloquear", "Bloquear número"],
    ["bloquear contato", "Bloquear número"],
    ["como agendar uma mensagem", "Agendar mensagem"],
    ["mensagem programar", "Agendar mensagem"],
    ["feriado", "Recesso e férias coletivas"],
    ["2fa", "Verificação em duas etapas"],
    ["reconectar", "Conectar WhatsApp por QR code"],
    ["stories", "Resposta ao status do WhatsApp"],
    ["alerta sonoro", "Som das mensagens"],
  ])("«%s» acha «%s»", (busca, nome) => {
    expect(achar(busca)).toContain(nome);
  });

  it("o nome vem antes da descrição", () => {
    expect(achar("nota interna")[0]).toBe("Nota interna");
  });

  it("uma palavra que não existe não acha nada", () => {
    expect(achar("bloquear xilofone")).toEqual([]);
  });

  it("aceita um erro de digitação, sem confundir palavras curtas", () => {
    const f = textos(FUNCOES.find((x) => x.nome === "Transferir conversa")!);
    expect(casaComErro("transfeirr", f)).toBe(true);
    expect(casaComErro("tranferir conversa", f)).toBe(true);
    expect(quaseIgual("nota", "rota")).toBe(false);
    expect(quaseIgual("agenda", "venda")).toBe(false);
  });

  it("toda função aponta para uma tela do catálogo, sem nome repetido", () => {
    const telas = new Set<string>(NAV_CATALOG.map((d) => d.href));
    for (const f of FUNCOES) {
      expect(telas.has(f.tela), f.nome).toBe(true);
      if (f.href) expect(f.href.split("?")[0]).toBe(f.tela);
    }
    expect(new Set(FUNCOES.map((f) => f.nome)).size).toBe(FUNCOES.length);
  });

  it("quem não alcança a tela não vê a função", () => {
    expect(funcoesVisiveis(new Set(["/app/inbox"])).every((f) => f.tela === "/app/inbox")).toBe(true);
    expect(funcoesVisiveis(new Set())).toEqual([]);
  });
});
