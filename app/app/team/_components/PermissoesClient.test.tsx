/**
 * Aba Permissões da Equipe (docs/specs/permissoes-por-cargo.md, "A tela").
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import { montarGrade } from "@/lib/permissoes/escrita";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() } }));

import { apiClient } from "@/lib/api/client";

import { PermissoesClient } from "./PermissoesClient";

const AGENTE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function grade(linhasDoCargo: Array<{ recurso: string; cargo: string; nivel: string }> = [], excecoes: Array<{ user_id: string; recurso: string; nivel: string }> = []) {
  return { data: montarGrade(linhasDoCargo, excecoes, new Map([[AGENTE, "agent"]])) };
}

const membros = {
  data: [
    { user_id: AGENTE, role: "agent", full_name: "Filipi", email: "f@x.test", accepted_at: "2026-01-01", revoked_at: null },
    { user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", role: "admin", full_name: "Dono", email: "d@x.test", accepted_at: "2026-01-01", revoked_at: null },
  ],
};

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PermissoesClient />
    </QueryClientProvider>,
  );
}

const linha = (rotulo: string) => screen.getByRole("row", { name: new RegExp(`^${rotulo}`) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockImplementation(async (path: string) => (path === "/api/v1/team" ? membros : grade()) as never);
  vi.mocked(apiClient.put).mockResolvedValue({ data: {} } as never);
  vi.mocked(apiClient.delete).mockResolvedValue({ data: {} } as never);
});

describe("PermissoesClient", () => {
  it("mostra_coluna_admin_fixa", async () => {
    montar();
    const desempenho = await waitFor(() => linha("Desempenho"));
    expect(within(desempenho).getByText("Gerencia (fixo)")).toBeInTheDocument();
  });

  it("nivel_acima_do_teto_vem_com_cadeado", async () => {
    montar();
    const adicionar = await waitFor(() => linha("Adicionar canal"));
    const atendente = within(adicionar).getByLabelText("Adicionar canal — Atendente");
    const gerencia = within(atendente).getByRole("option", { name: /Gerencia/ });
    expect(gerencia).toBeDisabled();
    expect(gerencia.textContent).toContain("Ainda não liberado para este cargo");
  });

  it("trocar_celula_chama_put_e_mostra_o_selo", async () => {
    vi.mocked(apiClient.get)
      .mockImplementationOnce(async () => grade() as never)
      .mockImplementation(async (path: string) =>
        (path === "/api/v1/team" ? membros : grade([{ recurso: "/app/metrics", cargo: "manager", nivel: "nenhum" }])) as never,
      );
    montar();
    const desempenho = await waitFor(() => linha("Desempenho"));
    await userEvent.selectOptions(within(desempenho).getByLabelText("Desempenho — Gerente"), "nenhum");
    expect(apiClient.put).toHaveBeenCalledWith("/api/v1/permissoes", { recurso: "/app/metrics", cargo: "manager", nivel: "nenhum" });
    await waitFor(() => expect(within(linha("Desempenho")).getByText("Alterado")).toBeInTheDocument());
  });

  it("voltar_ao_padrao_chama_put_com_null", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (path: string) =>
      (path === "/api/v1/team" ? membros : grade([{ recurso: "/app/metrics", cargo: "manager", nivel: "nenhum" }])) as never,
    );
    montar();
    const desempenho = await waitFor(() => linha("Desempenho"));
    await userEvent.click(within(desempenho).getByRole("button", { name: "Voltar ao padrão: Desempenho — Gerente" }));
    expect(apiClient.put).toHaveBeenCalledWith("/api/v1/permissoes", { recurso: "/app/metrics", cargo: "manager", nivel: null });
  });

  it("adicionar_excecao", async () => {
    montar();
    await userEvent.click(await screen.findByRole("button", { name: "+ Adicionar exceção" }));
    await userEvent.selectOptions(screen.getByLabelText("Pessoa"), AGENTE);
    await userEvent.selectOptions(screen.getByLabelText("Recurso"), "/app/kanban");
    await userEvent.selectOptions(screen.getByLabelText("Nível"), "nenhum");
    // O Administrador não aparece como pessoa: ele é sempre "Gerencia".
    expect(within(screen.getByLabelText("Pessoa")).queryByText(/Dono/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Salvar exceção" }));
    expect(apiClient.put).toHaveBeenCalledWith("/api/v1/permissoes/pessoa", { user_id: AGENTE, recurso: "/app/kanban", nivel: "nenhum" });
  });

  it("lista_a_excecao_existente_com_o_nome", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (path: string) =>
      (path === "/api/v1/team" ? membros : grade([], [{ user_id: AGENTE, recurso: "/app/kanban", nivel: "nenhum" }])) as never,
    );
    montar();
    const item = await screen.findByRole("listitem", { name: /Filipi/ });
    expect(within(item).getByText(/Funis/)).toBeInTheDocument();
    await userEvent.click(within(item).getByRole("button", { name: /Tirar exceção/ }));
    expect(apiClient.delete).toHaveBeenCalledWith(`/api/v1/permissoes/pessoa?user_id=${AGENTE}&recurso=%2Fapp%2Fkanban`);
  });

  it("erro_da_api_aparece", async () => {
    vi.mocked(apiClient.put).mockRejectedValue(
      new ApiError(422, "acima_do_teto", undefined, "req-1", "Este cargo não pode receber mais acesso neste recurso."),
    );
    montar();
    const desempenho = await waitFor(() => linha("Desempenho"));
    await userEvent.selectOptions(within(desempenho).getByLabelText("Desempenho — Gerente"), "nenhum");
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível salvar");
  });
});
