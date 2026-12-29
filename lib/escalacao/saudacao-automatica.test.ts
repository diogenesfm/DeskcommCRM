import { describe, expect, it } from "vitest";

import { ehSaudacaoAutomatica, textoTemHabitoDeAutomatico } from "./saudacao-automatica";

const T0 = Date.parse("2026-12-28T17:00:00.000Z");
const em = (conversa: number, segundos: number) => ({
  conversation_id: `c${conversa}`,
  sent_at: new Date(T0 + conversa * 600_000 + segundos * 1000).toISOString(),
});

describe("textoTemHabitoDeAutomatico", () => {
  it("texto colado à mensagem do cliente em conversas diferentes é automático", () => {
    expect(textoTemHabitoDeAutomatico([em(1, 2), em(2, 1), em(3, 2)], [em(1, 0), em(2, 0), em(3, 0)])).toBe(true);
  });

  it("aceita a entrada carimbada um segundo depois da saudação (fora de ordem)", () => {
    expect(textoTemHabitoDeAutomatico([em(1, 2), em(2, 1), em(3, 0)], [em(1, 0), em(2, 0), em(3, 1)])).toBe(true);
  });

  it("texto que a equipe cola à mão não é, mesmo com uma coincidência", () => {
    expect(
      textoTemHabitoDeAutomatico([em(1, 2), em(2, 90), em(3, 45), em(4, 300)], [em(1, 0), em(2, 0), em(3, 0), em(4, 0)]),
    ).toBe(false);
  });

  it("duas conversas ainda não são hábito, nem três envios na mesma conversa", () => {
    expect(textoTemHabitoDeAutomatico([em(1, 2), em(2, 1)], [em(1, 0), em(2, 0)])).toBe(false);
    expect(textoTemHabitoDeAutomatico([em(1, 1), em(1, 2), em(1, 3)], [em(1, 0)])).toBe(false);
  });
});

describe("ehSaudacaoAutomatica", () => {
  const explode = { from: () => { throw new Error("banco fora"); } } as never;
  const alvo = { organizationId: "o", channelSessionId: "s" };

  it("texto curto nem consulta o banco; falha de leitura mantém a pausa", async () => {
    let consultas = 0;
    const conta = { from: () => { consultas += 1; throw new Error("x"); } } as never;
    expect(await ehSaudacaoAutomatica(conta, { ...alvo, body: "Olá, bom dia" })).toBe(false);
    expect(await ehSaudacaoAutomatica(conta, { ...alvo, body: null })).toBe(false);
    expect(consultas).toBe(0);
    expect(await ehSaudacaoAutomatica(explode, { ...alvo, body: "x".repeat(80) })).toBe(false);
  });
});
