import { describe, expect, it } from "vitest";

import { calcularSaldo, emDolar, provedorTemSaldo, registroDeSaldoSchema, type LinhaDeSaldo } from "./calculo";

const AGORA = new Date("2026-12-24T12:00:00Z");
const haDias = (n: number) => new Date(AGORA.getTime() - n * 86_400_000).toISOString();
const linha = (d: Partial<LinhaDeSaldo> = {}): LinhaDeSaldo => ({
  provider: "google",
  informado_cents: 1000,
  informado_em: haDias(10),
  recargas_cents: 0,
  gasto_desde_cents: 160,
  gasto_7d_cents: 140,
  gasto_30d_cents: 200,
  primeiro_gasto_em: haDias(40),
  chamadas_sem_custo: 0,
  ...d,
});

describe("calcularSaldo", () => {
  it("desconta o gasto e divide pelo ritmo de 7 dias", () => {
    expect(calcularSaldo(linha(), false, AGORA)).toMatchObject({
      saldo_cents: 840,
      total_cents: 1000,
      ritmo_diario_cents: 20,
      dias_restantes: 42,
      situacao: "ok",
      pede_correcao: false,
    });
  });

  it("recarga soma ao saldo informado", () => {
    expect(calcularSaldo(linha({ recargas_cents: 500 }), false, AGORA)).toMatchObject({ saldo_cents: 1340, total_cents: 1500 });
  });

  it("com 3 dias de uso divide por 3, e com poucas horas divide por 1", () => {
    expect(calcularSaldo(linha({ primeiro_gasto_em: haDias(3), gasto_7d_cents: 60 }), false, AGORA).ritmo_diario_cents).toBe(20);
    expect(calcularSaldo(linha({ primeiro_gasto_em: haDias(0.1), gasto_7d_cents: 60 }), false, AGORA).ritmo_diario_cents).toBe(60);
  });

  it("sem gasto recente não inventa um número de dias", () => {
    const s = calcularSaldo(linha({ gasto_7d_cents: 0, gasto_desde_cents: 0, primeiro_gasto_em: null }), false, AGORA);
    expect(s).toMatchObject({ dias_restantes: null, ritmo_diario_cents: 0, situacao: "ok" });
  });

  it("avisa com 7 dias ou menos, e não com 8", () => {
    expect(calcularSaldo(linha({ informado_cents: 300 }), false, AGORA)).toMatchObject({ dias_restantes: 7, situacao: "baixo" });
    expect(calcularSaldo(linha({ informado_cents: 320 }), false, AGORA)).toMatchObject({ dias_restantes: 8, situacao: "ok" });
  });

  it("gasto maior que o saldo aparece como zero e pede correção", () => {
    expect(calcularSaldo(linha({ gasto_desde_cents: 1200 }), false, AGORA)).toMatchObject({
      saldo_cents: 0,
      dias_restantes: 0,
      situacao: "acabou",
      pede_correcao: true,
    });
  });

  it("sem saldo informado não mostra saldo, mas a recusa do provedor aparece", () => {
    const l = linha({ informado_cents: null, informado_em: null });
    expect(calcularSaldo(l, false, AGORA)).toMatchObject({ saldo_cents: null, dias_restantes: null, situacao: "sem_saldo_informado" });
    expect(calcularSaldo(l, true, AGORA)).toMatchObject({ situacao: "acabou", recusado_por_credito: true });
  });

  it("saldo informado há mais de um ano pede correção", () => {
    expect(calcularSaldo(linha({ informado_em: haDias(366) }), false, AGORA).pede_correcao).toBe(true);
  });
});

describe("saldo lido no provedor", () => {
  it("vale no lugar do informado à mão, e os dias seguem o ritmo do CRM", () => {
    const l = linha({ informado_cents: 1000, gasto_desde_cents: 1200, informado_em: haDias(400) });
    expect(calcularSaldo(l, false, AGORA, 100)).toMatchObject({
      fonte: "provedor",
      saldo_cents: 100,
      total_cents: null,
      dias_restantes: 5,
      situacao: "baixo",
      pede_correcao: false,
    });
  });

  it("sem leitura, volta para o saldo informado", () => {
    expect(calcularSaldo(linha(), false, AGORA)).toMatchObject({ fonte: "informado", saldo_cents: 840 });
  });
});

describe("registro de saldo", () => {
  const base = { provider: "google", tipo: "recarga", valor_cents: 5000, currency: "USD" } as const;

  it("converte real pela cotação", () => {
    expect(emDolar({ valor_cents: 5400, currency: "BRL", cotacao: 5.4 })).toBe(1000);
    expect(emDolar({ valor_cents: 10000, currency: "BRL", cotacao: 5.43 })).toBe(1841.6206);
    expect(emDolar({ valor_cents: 5000, currency: "USD" })).toBe(5000);
  });

  it("cobra cotação no real e recusa no dólar; recarga zero não entra, saldo zero sim", () => {
    const aceita = (d: object) => registroDeSaldoSchema.safeParse({ ...base, ...d }).success;
    expect(aceita({})).toBe(true);
    expect(aceita({ currency: "BRL" })).toBe(false);
    expect(aceita({ currency: "BRL", cotacao: 5.4 })).toBe(true);
    expect(aceita({ cotacao: 5.4 })).toBe(false);
    expect(aceita({ valor_cents: 0 })).toBe(false);
    expect(aceita({ tipo: "saldo", valor_cents: 0 })).toBe(true);
    expect(aceita({ organization_id: "x" })).toBe(false);
  });

  it("assinatura, voz e desconhecido não têm saldo em dólar", () => {
    expect(["google", "anthropic"].every(provedorTemSaldo)).toBe(true);
    expect(["openai-assinatura", "elevenlabs", "typesafe", "nada"].some(provedorTemSaldo)).toBe(false);
  });
});
