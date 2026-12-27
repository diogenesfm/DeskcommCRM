import { describe, expect, it } from "vitest";

import { outraEmpresaGate, type GateContext } from "@/lib/agent-engine/guardrails/before-send";

const avaliar = (body: string, termosDeOutrasEmpresas?: string[]) =>
  outraEmpresaGate.evaluate({ body, termosDeOutrasEmpresas } as unknown as GateContext);

describe("a resposta da IA não cita outra empresa", () => {
  it("barra o nome da lista e ensina a refazer, sem repetir o termo", async () => {
    const r = await avaliar("Aqui é da padaria sao joao!", ["Padaria São João"]);
    expect(r).toMatchObject({ pass: false, code: "outra_empresa" });
    expect(JSON.stringify(r).toLowerCase()).not.toContain("padaria");
  });
  it("sem lista, ou sem citação, passa", async () => {
    expect(await avaliar("Aqui é da Padaria São João", [])).toEqual({ pass: true });
    expect(await avaliar("Aqui é da Padaria São João")).toEqual({ pass: true });
    expect(await avaliar("Bom dia!", ["Padaria São João"])).toEqual({ pass: true });
  });
});
