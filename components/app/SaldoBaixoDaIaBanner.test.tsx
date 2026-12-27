// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SaldoDoProvedor } from "@/lib/ai/saldo/calculo";

const estado = vi.hoisted(() => ({ role: "admin", get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: estado.get } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ activeOrg: { orgId: "org", role: estado.role } }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { SaldoBaixoDaIaBanner } from "./SaldoBaixoDaIaBanner";

const saldo = (d: Partial<SaldoDoProvedor>) =>
  ({ provider: "google", situacao: "ok", dias_restantes: 42, recusado_por_credito: false, ...d }) as SaldoDoProvedor;

function abrir(linhas: SaldoDoProvedor[]) {
  estado.get.mockResolvedValue({ data: linhas });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SaldoBaixoDaIaBanner />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  estado.role = "admin";
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("faixa de saldo baixo da IA", () => {
  it("diz ao administrador qual provedor está acabando, em quantos dias, e leva à tela", async () => {
    abrir([saldo({ situacao: "baixo", dias_restantes: 3 }), saldo({ provider: "anthropic" })]);
    const faixa = await screen.findByTestId("aviso-saldo-baixo");
    expect(faixa).toHaveTextContent("O saldo da IA está acabando");
    expect(faixa).toHaveTextContent("deve durar 3 dias");
    expect(faixa).not.toHaveTextContent("Anthropic");
    expect(screen.getByRole("link")).toHaveAttribute("href", "/app/ai/usage");
  });

  it("saldo zerado vira alerta", async () => {
    abrir([saldo({ situacao: "acabou", dias_restantes: 0 })]);
    expect(await screen.findByRole("alert")).toHaveTextContent("O saldo da IA acabou");
  });

  it("não repete o provedor que já recusou por crédito, nem avisa com saldo folgado", async () => {
    abrir([saldo({ situacao: "acabou", recusado_por_credito: true }), saldo({ provider: "anthropic" })]);
    await waitFor(() => expect(estado.get).toHaveBeenCalled());
    expect(screen.queryByTestId("aviso-saldo-baixo")).toBeNull();
  });

  it("gerente não vê a faixa e a consulta nem sai", () => {
    estado.role = "manager";
    abrir([saldo({ situacao: "baixo", dias_restantes: 1 })]);
    expect(estado.get).not.toHaveBeenCalled();
    expect(screen.queryByTestId("aviso-saldo-baixo")).toBeNull();
  });
});
