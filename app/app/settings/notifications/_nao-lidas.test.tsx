import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CONTAGEM_PADRAO } from "@/lib/inbox/contagem-de-nao-lidas";

const st = vi.hoisted(() => ({ carregar: vi.fn(), gravar: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/app/actions/settings/updateContagemDeNaoLidas", () => ({
  carregarContagemDeNaoLidas: st.carregar,
  updateContagemDeNaoLidas: st.gravar,
}));

import { ContagemDeNaoLidasCard } from "./_nao-lidas";

const chave = (item: string) => screen.getByTestId(`contagem-${item}`);
const ligado = (item: string) => chave(item).getAttribute("aria-checked");

beforeEach(() => {
  st.carregar.mockResolvedValue({ ...CONTAGEM_PADRAO, fornecedores: false });
  st.gravar.mockReset().mockResolvedValue({ ok: true });
});
afterEach(cleanup);

it("mostra a escolha gravada e grava só o que mudou, com o resto igual", async () => {
  render(<ContagemDeNaoLidasCard />);
  await waitFor(() => expect(ligado("fornecedores")).toBe("false"));
  expect(ligado("grupos")).toBe("true");
  fireEvent.click(chave("grupos"));
  await waitFor(() => expect(st.gravar).toHaveBeenCalledWith({ ...CONTAGEM_PADRAO, fornecedores: false, grupos: false }));
  expect(ligado("grupos")).toBe("false");
});

it("não gravou: a chave volta e a tela diz", async () => {
  st.gravar.mockResolvedValue({ ok: false });
  render(<ContagemDeNaoLidasCard />);
  await waitFor(() => expect(ligado("fornecedores")).toBe("false"));
  fireEvent.click(chave("grupos"));
  await screen.findByRole("alert");
  expect(ligado("grupos")).toBe("true");
});

it("sem ler a escolha, não deixa gravar por cima dela", async () => {
  st.carregar.mockResolvedValue(null);
  render(<ContagemDeNaoLidasCard />);
  await screen.findByRole("alert");
  expect((chave("grupos") as HTMLButtonElement).disabled).toBe(true);
});
