// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ orgId: "org-1", name: "Empresa Um" }),
  useUser: () => ({ organizations: [] }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [{ id: "canal-1", name: "Número de teste A" }] }),
  channelLabel: (c: { name: string }) => c.name,
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({ useContactTagVocabulary: () => ({ data: ["vip"] }) }));
vi.mock("@/hooks/team/useTeamMembers", () => ({ useTeamMembers: () => ({ data: { data: [] } }) }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get } }));
vi.mock("@/lib/auth/org-da-aba", () => ({ HEADER_ORG_DA_ABA: "x-org-da-aba", orgDaAba: () => ({ orgId: "org-1" }) }));

import { ExportContactsDialog } from "./ExportContactsDialog";

const abrir = (filtroDaTela: React.ComponentProps<typeof ExportContactsDialog>["filtroDaTela"] = null) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ExportContactsDialog open onOpenChange={() => {}} origens={[]} filtroDaTela={filtroDaTela} />
    </QueryClientProvider>,
  );
const ultima = () => String(get.mock.calls.at(-1)?.[0]);

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: { total: 7, teto: 5000 } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("mostra a empresa e quantos contatos vão sair, com todos marcado", async () => {
  abrir();
  expect(await screen.findByText(/Contatos no arquivo: 7/)).toBeTruthy();
  expect(screen.getByRole("dialog").textContent).toContain("Empresa Um");
  expect((screen.getByLabelText("Todos os contatos") as HTMLInputElement).checked).toBe(true);
  expect(ultima()).not.toContain("categoria");
});

it("fornecedor, spam e parceiros entram juntos, e o arquivo pede a mesma coisa que a contagem", async () => {
  const baixar = vi.fn(async () => new Response("{}", { status: 422 }));
  vi.stubGlobal("fetch", baixar);
  abrir();
  fireEvent.click(screen.getByLabelText("Escolher por categoria e outros filtros"));
  for (const c of ["Fornecedor", "Spam", "Equipe e parceiros"]) fireEvent.click(screen.getByLabelText(c));
  fireEvent.change(screen.getByLabelText("Conexão"), { target: { value: "canal-1" } });
  await waitFor(() => expect(ultima()).toContain("conexao=canal-1"));
  for (const c of ["fornecedor", "spam", "equipe"]) expect(ultima()).toContain(`categoria=${c}`);
  await screen.findByText(/Contatos no arquivo: 7/);
  fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
  await waitFor(() => expect(baixar).toHaveBeenCalled());
  const [url, init] = baixar.mock.calls[0] as unknown as [string, RequestInit];
  expect(`${url}&contar=1`).toBe(ultima());
  expect(init.headers).toEqual({ "x-org-da-aba": "org-1" });
});

it("com a lista filtrada, começa pelo filtro da tela", async () => {
  abrir({ categorias: ["spam"] } as never);
  await waitFor(() => expect(ultima()).toContain("categoria=spam"));
});

it("sem contatos no recorte, não deixa exportar", async () => {
  get.mockResolvedValue({ data: { total: 0, teto: 5000 } });
  abrir();
  await screen.findByText(/Contatos no arquivo: 0/);
  expect((screen.getByRole("button", { name: "Exportar" }) as HTMLButtonElement).disabled).toBe(true);
});
