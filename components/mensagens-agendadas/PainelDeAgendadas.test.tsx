/** A tela "Mensagens agendadas", medida como a pessoa usa: filtra, edita, cancela. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { get, post, patch, remover, niveis } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ data: { status: "sent" } })),
  patch: vi.fn(async (..._a: unknown[]) => ({})),
  remover: vi.fn(async (..._a: unknown[]) => ({})),
  niveis: new Map<string, boolean>(),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/auth/usePermissao", () => ({
  usePodeGerenciar: (id: string) => niveis.get(id) ?? true,
  usePermissao: () => "gerenciar",
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { get, post, patch, delete: remover } }));

import { ApiError } from "@/lib/api/types";
import { buscaDosFiltros, PainelDeAgendadas } from "./PainelDeAgendadas";

const LINHA = {
  id: "ag-1",
  conversation_id: "conv-1",
  contact_id: "c-1",
  title: null,
  body: "Lembrete da visita",
  scheduled_at: "2099-01-10T12:00:00.000Z",
  status: "agendada",
  se_desconectado: "esperar",
  motivo: null,
  created_at: "2026-12-18T10:00:00.000Z",
  recorrencia: "semanal",
  intervalo_dias: null,
  inicio_local: "2099-01-10T09:00",
  termino_local: null,
  tz: "America/Sao_Paulo",
  midia_path: null,
  midia_tipo: null,
  midia_mime: null,
  midia_nome: null,
  midia_tamanho: null,
  channel_session_id: "canal-1",
  created_by_user_id: "u-1",
  mensagem: null,
  contato: { name: "Ana Cliente", phone_number: "5511999990000" },
};
let linhas: unknown[] = [];

function abrir() {
  get.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/v1/channel-sessions"))
      return { data: [{ id: "canal-1", display_name: "Comercial", phone_number: null }] };
    if (url.startsWith("/api/v1/team/assignable")) return { data: [{ user_id: "u-1", role: "agent", full_name: "Filipi" }] };
    return { data: linhas, meta: { total: linhas.length, has_more: false } };
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PainelDeAgendadas />
    </QueryClientProvider>,
  );
}
const ultimaBusca = () => {
  const urls = get.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/v1/mensagens-agendadas"));
  return new URL(urls.at(-1)!, "http://x").searchParams;
};

beforeEach(() => {
  linhas = [LINHA];
  niveis.clear();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("PainelDeAgendadas", () => {
  it("abre nas pendentes e mostra cliente, texto, canal, quem agendou e repetição", async () => {
    abrir();
    const item = await screen.findByRole("listitem");
    expect(ultimaBusca().get("situacao")).toBe("agendada");
    await waitFor(() => expect(item.textContent).toContain("Comercial · Filipi · Semanal"));
    expect(item.textContent).toContain("Ana Cliente");
    expect(item.textContent).toContain("Lembrete da visita");
    expect(within(item).getByRole("link").getAttribute("href")).toBe("/app/inbox?id=conv-1");
  });

  it("⭐ a que falhou tem \"Reenviar agora\"; a pendente e a cancelada por alguém, não", async () => {
    linhas = [
      { ...LINHA, id: "ag-falhou", status: "falhou", motivo: "envio_recusado" },
      LINHA,
      { ...LINHA, id: "ag-canc", status: "cancelada", motivo: "cancelada_pelo_atendente" },
    ];
    abrir();
    const botao = await screen.findByRole("button", { name: "Reenviar agora" });
    fireEvent.click(botao);
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/v1/mensagens-agendadas/ag-falhou/reenviar", {}));
  });

  it("quando a mensagem pode já ter chegado, pergunta antes de reenviar", async () => {
    linhas = [{ ...LINHA, status: "falhou", motivo: "envio_recusado" }];
    post.mockRejectedValueOnce(new ApiError(409, "confirmacao_necessaria", undefined, "r", "x"));
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Reenviar agora" }));
    fireEvent.click(await screen.findByRole("button", { name: "Enviar de novo" }));
    await waitFor(() => expect(post).toHaveBeenLastCalledWith("/api/v1/mensagens-agendadas/ag-1/reenviar", { confirmado: true }));
  });

  it("os filtros vão para o servidor", async () => {
    abrir();
    await screen.findByRole("option", { name: "Filipi" });
    await screen.findByRole("option", { name: "Comercial" });
    fireEvent.change(screen.getByLabelText("Situação"), { target: { value: "falhou" } });
    fireEvent.change(screen.getByLabelText("Canal"), { target: { value: "canal-1" } });
    fireEvent.change(screen.getByLabelText("Quem agendou"), { target: { value: "u-1" } });
    await waitFor(() => {
      const b = ultimaBusca();
      expect([b.get("situacao"), b.get("canal"), b.get("atendente")]).toEqual(["falhou", "canal-1", "u-1"]);
    });
  });

  it("cancelar pede confirmação e avisa que a repetição inteira para", async () => {
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: /Cancelar mensagem agendada/ }));
    expect(remover).not.toHaveBeenCalled();
    const aviso = await screen.findByRole("alertdialog");
    expect(aviso.textContent).toContain("A repetição inteira para aqui");
    fireEvent.click(within(aviso).getByRole("button", { name: "Cancelar mensagem" }));
    await waitFor(() => expect(remover).toHaveBeenCalledWith("/api/v1/mensagens-agendadas/ag-1"));
  });

  it("editar abre o formulário da conversa preenchido e salva na mesma linha", async () => {
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: /Editar agendamento/ }));
    const texto = (await screen.findByLabelText("Mensagem")) as HTMLTextAreaElement;
    expect(texto.value).toBe("Lembrete da visita");
    fireEvent.change(texto, { target: { value: "Novo texto" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch.mock.calls[0]![0]).toBe("/api/v1/mensagens-agendadas/ag-1");
    expect(patch.mock.calls[0]![1]).toMatchObject({ body: "Novo texto", recorrencia: "semanal", inicio_local: "2099-01-10T09:00" });
  });

  it.each(["/app/mensagens-agendadas", "/app/inbox"])("quem só vê em %s não tem editar nem cancelar", async (recurso) => {
    niveis.set(recurso, false);
    abrir();
    await screen.findByRole("listitem");
    expect(screen.queryByRole("button", { name: /Editar agendamento/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancelar mensagem agendada/ })).toBeNull();
  });

  it("a que já saiu não oferece editar nem cancelar", async () => {
    linhas = [{ ...LINHA, status: "encaminhada", mensagem: { status: "failed" } }];
    abrir();
    const item = await screen.findByRole("listitem");
    expect(item.textContent).toContain("Falhou");
    expect(within(item).getAllByRole("button").map((b) => b.textContent)).toEqual(["Reenviar agora"]);
  });

  it("sem linha com filtro, oferece limpar", async () => {
    linhas = [];
    abrir();
    await screen.findByText(/Nada programado para sair/);
    fireEvent.change(screen.getByLabelText("Situação"), { target: { value: "cancelada" } });
    fireEvent.click(await screen.findByRole("button", { name: "Limpar filtros" }));
    await screen.findByText(/Nada programado para sair/);
  });
});

describe("buscaDosFiltros", () => {
  it("o período cobre o dia final inteiro, no fuso de quem olha", () => {
    const b = new URLSearchParams(
      buscaDosFiltros({ situacao: "todas", de: "2026-12-18", ate: "2026-12-18", canal: "", atendente: "" }, 2),
    );
    expect(b.get("de")).toBe(new Date(2026, 11, 18).toISOString());
    expect(b.get("ate")).toBe(new Date(2026, 11, 19).toISOString());
    expect(b.get("offset")).toBe("40");
  });
});
