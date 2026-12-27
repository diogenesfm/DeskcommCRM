import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({ papel: vi.fn(), filtros: [] as unknown[][], erro: null as { message: string } | null }));
const EM = "2026-12-21T10:00:00Z";
const TABELAS: Record<string, unknown[]> = {
  llm_calls: [{ contact_id: "c", created_at: EM, input_tokens: 10, output_tokens: 2, cost_cents: 3 }],
  auditorias_de_atendimento: [{ contact_id: "c", created_at: "2026-12-21T10:00:01Z", atendente_user_id: "ana", autor: "pessoa" }],
};
vi.mock("@/lib/auth/require-role", () => ({ requireRole: estado.papel }));
vi.mock("@/lib/users/nome-do-atendente", () => ({ nomesDosAtendentesCom: async () => new Map([["ana", "Ana"]]) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      const q: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve({ data: TABELAS[tabela], error: estado.erro, count: TABELAS[tabela]!.length }).then(ok),
      };
      for (const m of ["select", "eq", "gte", "lte", "order", "range"]) {
        q[m] = (...a: unknown[]) => (estado.filtros.push([tabela, m, ...a]), q);
      }
      return q;
    },
  }),
}));

import { GET } from "./route";

const chamar = (qs = "") => GET(new NextRequest(`http://localhost/api/v1/ai/usage/auditoria-por-atendente${qs}`));

beforeEach(() => {
  estado.filtros = [];
  estado.erro = null;
  estado.papel.mockResolvedValue({ ok: true, user: { id: "g", idioma: "pt-BR" }, org: { orgId: "org-a", role: "manager" } });
});

describe("GET auditoria-por-atendente", () => {
  it("pede papel de gerente e barra quem não tem", async () => {
    estado.papel.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await chamar()).status).toBe(403);
    expect(estado.papel).toHaveBeenCalledWith("manager", expect.anything());
    expect(estado.filtros).toEqual([]);
  });

  it("soma por pessoa, com as duas leituras presas à empresa da sessão", async () => {
    const r = await chamar("?from=2026-12-01&to=2026-12-26");
    expect((await r.json()).data).toEqual([
      { tipo: "pessoa", user_id: "ana", nome: "Ana", chamadas: 1, sem_custo: 0, input_tokens: 10, output_tokens: 2, custo_cents: 3 },
    ]);
    for (const tabela of Object.keys(TABELAS)) expect(estado.filtros).toContainEqual([tabela, "eq", "organization_id", "org-a"]);
  });

  it("falha de leitura não vira soma parcial", async () => {
    estado.erro = { message: "x" };
    expect((await chamar()).status).toBe(500);
  });
});
