// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));

import { GastoDaAuditoriaPorAtendente } from "./GastoDaAuditoriaPorAtendente";

const linha = (d: object) => ({
  tipo: "pessoa", user_id: "u", nome: "Ana", chamadas: 2, sem_custo: 0,
  input_tokens: 12000, output_tokens: 900, custo_cents: 45, ...d,
});
function abrir(data: object[]) {
  api.get.mockResolvedValue({ data });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GastoDaAuditoriaPorAtendente filtros={{ from: "2026-12-01", to: "2026-12-26", agent_id: "x" }} />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("gasto da auditoria por atendente", () => {
  it("mostra tokens e custo por pessoa e explica o que ficou sem pessoa", async () => {
    abrir([linha({}), linha({ tipo: "nao_identificado", user_id: null, nome: null, custo_cents: 10 })]);
    const ana = (await screen.findByText("Ana")).closest("tr")!;
    expect(ana).toHaveTextContent("12.000");
    expect(ana.textContent!.replace(/\s/g, " ")).toContain("US$ 0,45");
    expect(screen.getByText("Sem atendente identificado")).toBeInTheDocument();
    expect(screen.getByText(/não é dividido entre a equipe/)).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith("/api/v1/ai/usage/auditoria-por-atendente?from=2026-12-01&to=2026-12-26");
  });

  it("sem auditoria no período, o quadro não aparece", async () => {
    abrir([]);
    await waitFor(() => expect(screen.queryByTestId("gasto-da-auditoria")).toBeNull());
  });
});
