// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SaldoDoProvedor } from "@/lib/ai/saldo/calculo";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get, post } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));

import { lerCotacao, SaldoDosProvedores } from "./SaldoDosProvedores";

const saldo = (d: Partial<SaldoDoProvedor> = {}): SaldoDoProvedor => ({
  provider: "google",
  fonte: "informado",
  situacao: "ok",
  saldo_cents: 840,
  total_cents: 1000,
  gasto_desde_cents: 160,
  gasto_30d_cents: 200,
  ritmo_diario_cents: 20,
  dias_restantes: 42,
  informado_em: "2026-12-14T12:00:00Z",
  pede_correcao: false,
  chamadas_sem_custo: 0,
  recusado_por_credito: false,
  ...d,
});

function abrir(linhas: SaldoDoProvedor[], isAdmin = true) {
  get.mockResolvedValue({ data: linhas });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SaldoDosProvedores isAdmin={isAdmin} />
    </QueryClientProvider>,
  );
}

beforeEach(() => post.mockResolvedValue({ data: { id: "x" } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("cartão de saldo", () => {
  it("mostra saldo, gasto, ritmo e dias", async () => {
    abrir([saldo()]);
    const texto = (await screen.findByTestId("saldo-google")).textContent!.replace(/\s/g, " ");
    for (const t of ["US$ 8,40", "restantes de US$ 10,00", "US$ 1,60", "US$ 0,20 por dia", "42 dias"]) expect(texto).toContain(t);
  });

  it("quem não é administrador vê o saldo e nenhum botão", async () => {
    abrir([saldo()], false);
    await screen.findByTestId("saldo-google");
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("sem saldo informado oferece só informar", async () => {
    abrir([saldo({ situacao: "sem_saldo_informado", saldo_cents: null, total_cents: null, dias_restantes: null, informado_em: null })]);
    await screen.findByRole("button", { name: "Informar saldo atual" });
    expect(screen.queryByRole("button", { name: "Registrar recarga" })).toBeNull();
  });

  it("saldo lido no provedor diz a origem e não pede registro à mão", async () => {
    abrir([saldo({ provider: "openrouter", fonte: "provedor", total_cents: null, informado_em: null })]);
    const cartao = await screen.findByTestId("saldo-openrouter");
    expect(cartao.textContent!.replace(/\s/g, " ")).toContain("US$ 8,40");
    expect(cartao).toHaveTextContent("Lido direto na conta do provedor.");
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("a recarga envia o valor em centavos, e só com valor", async () => {
    abrir([saldo()]);
    fireEvent.click(await screen.findByRole("button", { name: "Registrar recarga" }));
    const salvar = screen.getByRole("button", { name: "Salvar" }) as HTMLButtonElement;
    expect(salvar.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "50,00" } });
    expect(salvar.disabled).toBe(false);
    fireEvent.click(salvar);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/api/v1/ai/saldo", { provider: "google", tipo: "recarga", valor_cents: 5000, currency: "USD" }),
    );
  });

  it("cotação aceita vírgula ou ponto e recusa o que não é número", () => {
    expect([lerCotacao("5,43"), lerCotacao("5.43"), lerCotacao(""), lerCotacao("0"), lerCotacao("abc")]).toEqual([5.43, 5.43, null, null, null]);
  });
});
