import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PainelDeRenovacoes } from "./PainelDeRenovacoes";

const push = vi.fn();
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ activeOrg: { orgId: "org" } }) }));
vi.mock("@/hooks/auth/usePermissao", () => ({ usePodeGerenciar: () => true }));
vi.mock("@/components/channels/SeletorDeCanalParaConversa", () => ({
  useConversaNovaComEscolhaDeCanal: ({ aoAbrir }: { aoAbrir: (id: string) => Promise<void> }) => ({ iniciarConversa: () => aoAbrir("conversa-1"), abrindo: false, seletor: null }),
}));

const venda = {
  id: "v1", contact_id: null, nome: "Ana Souza", telefone: "+5562981890001", email: null, produto: "Antivírus X", quantidade: 1, valor_centavos: null, comprado_em: "2025-01-10",
  vence_em: "2026-01-10", prazo_estimado: true, vendedor: null, equipamento: null, observacao: null, situacao: "ativa", preparada_em: null, dias: -10, comprou_de_novo_em: null,
};
const contagem = { vencidas: 1, "30": 0, "60": 0, "90": 0, sem_telefone: 0, a_conferir: 1, encerradas: 0, todas: 1 };
const abrir = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PainelDeRenovacoes />
    </QueryClientProvider>,
  );

beforeEach(() => {
  api.get.mockResolvedValue({ data: { linhas: [venda], total: 1, contagem } });
  api.post.mockResolvedValue({ data: { url: "/app/inbox?id=conversa-1&rascunho=r1", gravadas: 1, ja_existiam: 0, ligadas: 0 } });
  api.patch.mockResolvedValue({ data: { salvo: true } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PainelDeRenovacoes", () => {
  it("prepara a mensagem da venda clicada e abre a conversa, sem enviar nada", async () => {
    abrir();
    expect(await screen.findByText("Venceu há 10 dias")).toBeInTheDocument();
    expect(screen.getByText("Prazo de 1 ano presumido: confira")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Preparar mensagem" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/app/inbox?id=conversa-1&rascunho=r1"));
    expect(api.post.mock.calls).toEqual([["/api/v1/renovacoes/v1/mensagem", { conversation_id: "conversa-1" }]]);
  });

  it("muda a situação", async () => {
    abrir();
    fireEvent.change(await screen.findByLabelText("Situação"), { target: { value: "renovada" } });
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/api/v1/renovacoes/v1", { situacao: "renovada" }));
  });

  it("a chave de licença colada não vai para o servidor", async () => {
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Importar planilha" }));
    fireEvent.change(screen.getByLabelText("Conteúdo da planilha"), {
      target: { value: "Nome\tProduto\tData da compra\tChave\nBia\tAntivírus 2 anos\t10/01/2026\tAAAAA-BBBBB-CCCCC-DDDDD" },
    });
    expect(screen.getByText("1 vendas prontas para importar")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Importar" }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(api.post.mock.calls[0]![1].linhas[0]).toMatchObject({ nome: "Bia", vence_em: "2028-01-10" });
    expect(JSON.stringify(api.post.mock.calls)).not.toContain("AAAAA");
  });
});
