import { describe, expect, it } from "vitest";

import { gastoPorAtendente, type AuditoriaDoGasto, type ChamadaDaAuditoria } from "./gasto-por-atendente";

const chamada = (contact_id: string | null, hora: string, cost_cents: number | null = 10): ChamadaDaAuditoria => ({
  contact_id,
  created_at: `2026-12-21T${hora}Z`,
  input_tokens: 1000,
  output_tokens: 100,
  cost_cents,
});
const auditoria = (contact_id: string, hora: string, atendente_user_id: string | null, autor = "pessoa"): AuditoriaDoGasto => ({
  contact_id,
  created_at: `2026-12-21T${hora}Z`,
  atendente_user_id,
  autor,
});

describe("gasto da auditoria por atendente", () => {
  it("liga cada chamada à auditoria que ela gerou e soma por pessoa", () => {
    const r = gastoPorAtendente(
      [chamada("c1", "10:00:00"), chamada("c2", "10:01:00", 30), chamada("c3", "10:02:00", null)],
      [auditoria("c1", "10:00:01", "ana"), auditoria("c2", "10:01:01", "bia"), auditoria("c3", "10:02:01", "ana")],
    );
    expect(r).toEqual([
      { tipo: "pessoa", user_id: "bia", chamadas: 1, sem_custo: 0, input_tokens: 1000, output_tokens: 100, custo_cents: 30 },
      { tipo: "pessoa", user_id: "ana", chamadas: 2, sem_custo: 1, input_tokens: 2000, output_tokens: 200, custo_cents: 10 },
    ]);
  });

  it("duas conversas do mesmo contato ficam com quem atendeu cada uma", () => {
    const r = gastoPorAtendente(
      [chamada("c1", "10:00:00", 5), chamada("c1", "10:00:10", 7)],
      [auditoria("c1", "10:00:01", "ana"), auditoria("c1", "10:00:11", "bia")],
    );
    expect(r.map((l) => [l.user_id, l.custo_cents])).toEqual([["bia", 7], ["ana", 5]]);
  });

  it("a tentativa que não virou auditoria não é cobrada de ninguém", () => {
    const r = gastoPorAtendente(
      [chamada("c1", "10:00:00", 5), chamada("c1", "10:00:10", 7)],
      [auditoria("c1", "10:00:11", "bia")],
    );
    expect(r.map((l) => [l.tipo, l.user_id, l.custo_cents])).toEqual([["pessoa", "bia", 7], ["nao_identificado", null, 5]]);
  });

  it("chamada antiga (sem contato) e auditoria distante ficam sem pessoa, nunca rateadas", () => {
    const r = gastoPorAtendente(
      [chamada(null, "10:00:00"), chamada("c1", "08:00:00")],
      [auditoria("c1", "10:00:00", "ana")],
    );
    expect(r).toEqual([
      { tipo: "nao_identificado", user_id: null, chamadas: 2, sem_custo: 0, input_tokens: 2000, output_tokens: 200, custo_cents: 20 },
    ]);
  });

  it("conversa só do agente de IA é linha à parte, mesmo atribuída a uma pessoa", () => {
    const r = gastoPorAtendente([chamada("c1", "10:00:00")], [auditoria("c1", "10:00:01", "ana", "agente")]);
    expect(r).toMatchObject([{ tipo: "agente", user_id: null, chamadas: 1 }]);
  });
});
