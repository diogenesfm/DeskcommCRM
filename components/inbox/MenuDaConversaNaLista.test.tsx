/**
 * O MENU DO BOTÃO DIREITO (docs/specs/menu-do-botao-direito.md): o que aparece
 * para cada papel e tipo de conversa, e o que cada item chama.
 *
 * ─── SABOTAGEM (linha para reverter: `MenuDaConversaNaLista.tsx`) ─────────────
 * - Mostrar "Limpar" ou "Sair do grupo" sem `gerente`: cai "atendente não vê".
 * - Chamar a rota de sair sem confirmação: cai "sair do grupo pede confirmação".
 * - Tirar a referência `confirmando`: a confirmação some junto com o menu.
 */
import { PROVIDERS_DE_MENSAGEM, capabilitiesOf } from "@/lib/channels/capabilities";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

import { conversaDeExemplo } from "./__fixtures__/conversa";
import { MenuDaConversaNaLista } from "./MenuDaConversaNaLista";

const estado = vi.hoisted(() => ({
  papel: "agent" as string,
  post: vi.fn(),
  arquivar: vi.fn(),
  etiquetas: vi.fn(),
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuthOpcional: () => ({ activeOrg: { orgId: "org-1", role: estado.papel } }),
  useAuth: () => ({ user: { id: "u1" }, activeOrg: { orgId: "org-1", role: estado.papel } }),
  usePermission: () => true,
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: estado.post, get: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useArchiveConversation: () => ({ mutate: estado.arquivar, isPending: false }),
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate: estado.etiquetas, isPending: false }),
  useConversationTagVocabulary: () => ({ data: ["VIP"] }),
}));
vi.mock("@/hooks/inbox/useAssinaturaTemporaria", () => ({
  useAssinaturaTemporaria: () => ({ estado: { data: undefined }, ligar: { mutate: vi.fn() }, desligar: { mutate: vi.fn() } }),
}));
vi.mock("next/link", () => ({
  default: ({ children, href, ...resto }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...resto}>
      {children}
    </a>
  ),
}));

function montar(conversa: Partial<ConversationWithContact> = {}, extra: Partial<Parameters<typeof MenuDaConversaNaLista>[0]> = {}) {
  const onFechar = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MenuDaConversaNaLista
        conversation={{ ...conversaDeExemplo.conversation, ...conversa } as ConversationWithContact}
        ponto={{ x: 10, y: 10 }}
        estaAberta={false}
        onFechar={onFechar}
        {...extra}
      />
    </QueryClientProvider>,
  );
  return { onFechar };
}

/** Um canal que sai de grupo, achado pela capacidade e não pelo nome. */
const canalQueSaiDeGrupo = PROVIDERS_DE_MENSAGEM.find((p) => capabilitiesOf(p).groups === "full");
const grupoQueSai = {
  is_group: true,
  group_chat_id: "1@g.us",
  channel_sessions: { provider: canalQueSaiDeGrupo },
} as unknown as Partial<ConversationWithContact>;

beforeEach(() => {
  estado.papel = "agent";
  estado.post.mockReset();
  estado.post.mockResolvedValue({ data: {} });
  estado.arquivar.mockReset();
  estado.etiquetas.mockReset();
});

const contato = (extra: Record<string, unknown>) =>
  ({ contacts: { id: "c1", is_blocked: false, blocked_reason: null, tags: [], ...extra } }) as unknown as Partial<ConversationWithContact>;

describe("bloquear o número pelo menu", () => {
  it("bloquear só grava depois da confirmação", async () => {
    montar(contato({}));
    fireEvent.click(screen.getByTestId("acao-bloquear-numero"));
    expect(estado.post).not.toHaveBeenCalled();
    expect(await screen.findByText("Bloquear este número no CRM?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Bloquear número" }));
    await waitFor(() =>
      expect(estado.post).toHaveBeenCalledWith(expect.stringMatching(/\/bloqueio$/), { bloqueado: true }),
    );
  });

  it("bloqueado pela equipe: desbloqueia direto e não mostra as categorias", async () => {
    montar(contato({ is_blocked: true, blocked_reason: "manual" }));
    expect(screen.queryByTestId("acao-bloquear-numero")).toBeNull();
    expect(screen.queryByText("Categoria do contato")).toBeNull();
    fireEvent.click(screen.getByTestId("acao-desbloquear-numero"));
    await waitFor(() =>
      expect(estado.post).toHaveBeenCalledWith(expect.stringMatching(/\/bloqueio$/), { bloqueado: false }),
    );
  });

  it("quem pediu PARAR e grupo não têm nenhum dos dois", () => {
    montar(contato({ is_blocked: true, blocked_reason: "stop_keyword" }));
    expect(screen.queryByTestId("acao-bloquear-numero")).toBeNull();
    expect(screen.queryByTestId("acao-desbloquear-numero")).toBeNull();
    montar(grupoQueSai);
    expect(screen.queryByTestId("acao-bloquear-numero")).toBeNull();
  });
});

describe("etiquetas e seleção pelo botão direito (docs/specs/caixa-de-entrada.md)", () => {
  const abrirEtiquetas = async (tags: string[] = []) => {
    montar({ tags } as Partial<ConversationWithContact>);
    const gatilho = screen.getByTestId("menu-lista-etiquetas");
    expect(gatilho).toHaveTextContent("Etiquetas");
    fireEvent.click(gatilho);
    return screen.findByTestId("menu-lista-etiqueta-busca");
  };

  it("marca duas etiquetas em sequência sem perder a primeira", async () => {
    await abrirEtiquetas(["antiga"]);
    fireEvent.click(screen.getByTestId("menu-lista-etiqueta-VIP"));
    expect(estado.etiquetas.mock.lastCall![0].tags).toEqual(["antiga", "VIP"]);
    expect(screen.getByTestId("menu-lista-etiqueta-VIP")).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByTestId("menu-lista-etiqueta-antiga"));
    expect(estado.etiquetas.mock.lastCall![0].tags).toEqual(["VIP"]);
  });

  it("a busca filtra; o que já existe não é recriado; o novo oferece Criar", async () => {
    const campo = await abrirEtiquetas();
    fireEvent.change(campo, { target: { value: "vip" } });
    expect(screen.getByTestId("menu-lista-etiqueta-VIP")).toBeInTheDocument();
    expect(screen.queryByTestId("menu-lista-etiqueta-criar")).toBeNull();
    fireEvent.keyDown(campo, { key: "Enter" });
    expect(estado.etiquetas.mock.lastCall![0].tags).toEqual(["VIP"]);

    fireEvent.change(campo, { target: { value: "orçamento" } });
    expect(screen.queryByTestId("menu-lista-etiqueta-VIP")).toBeNull();
    fireEvent.click(screen.getByTestId("menu-lista-etiqueta-criar"));
    expect(estado.etiquetas.mock.lastCall![0].tags).toEqual(["VIP", "orçamento"]);
  });

  it("a seta para baixo leva do campo à primeira etiqueta", async () => {
    const campo = await abrirEtiquetas();
    campo.focus();
    fireEvent.keyDown(campo, { key: "ArrowDown" });
    expect(screen.getByTestId("menu-lista-etiqueta-VIP")).toHaveFocus();
  });

  it("Selecionar só existe para quem age em lote e leva a conversa", () => {
    montar();
    expect(screen.queryByTestId("menu-lista-selecionar")).toBeNull();
    const onSelecionar = vi.fn();
    montar({}, { onSelecionar });
    fireEvent.click(screen.getByTestId("menu-lista-selecionar"));
    expect(onSelecionar).toHaveBeenCalledWith(conversaDeExemplo.conversation.id);
  });
});

describe("MenuDaConversaNaLista", () => {
  it("abre com as opções do WhatsApp e as do ⋯", () => {
    montar();
    for (const id of [
      "menu-lista-arquivar",
      "menu-lista-silenciar",
      "menu-lista-fixar",
      "menu-lista-nao-lida",
      "menu-lista-favorita",
      "menu-lista-etiquetas",
    ]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    // "Não lida" e "Fixar" não se repetem no bloco do ⋯.
    expect(screen.queryByTestId("acao-marcar-nao-lida")).toBeNull();
    expect(screen.queryByTestId("acao-fixar")).toBeNull();
  });

  it("atendente não vê Limpar nem Sair do grupo", () => {
    montar(grupoQueSai);
    expect(screen.queryByTestId("menu-lista-limpar")).toBeNull();
    expect(screen.queryByTestId("menu-lista-sair-do-grupo")).toBeNull();
  });

  it("gerente vê Limpar; Sair do grupo só em grupo do WhatsApp por QR", () => {
    estado.papel = "manager";
    montar();
    expect(screen.getByTestId("menu-lista-limpar")).toBeInTheDocument();
    expect(screen.queryByTestId("menu-lista-sair-do-grupo")).toBeNull();
  });

  it("sair do grupo pede confirmação e só então chama a rota", async () => {
    estado.papel = "manager";
    montar(grupoQueSai);
    fireEvent.click(screen.getByTestId("menu-lista-sair-do-grupo"));
    expect(estado.post).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId("confirmar-acao-do-menu"));
    await waitFor(() =>
      expect(estado.post).toHaveBeenCalledWith(`/api/v1/conversations/${conversaDeExemplo.conversation.id}/sair-do-grupo`, {}),
    );
  });

  it("limpar pede confirmação; conversa já limpa oferece Desfazer", async () => {
    estado.papel = "manager";
    montar();
    fireEvent.click(screen.getByTestId("menu-lista-limpar"));
    fireEvent.click(await screen.findByTestId("confirmar-acao-do-menu"));
    await waitFor(() =>
      expect(estado.post).toHaveBeenCalledWith(`/api/v1/conversations/${conversaDeExemplo.conversation.id}/limpar`, {
        desfazer: false,
      }),
    );
  });

  it("conversa limpa: Desfazer limpeza", async () => {
    estado.papel = "manager";
    montar({ metadata: { crm_limpa_em: "2026-12-15T00:00:00Z" } } as Partial<ConversationWithContact>);
    expect(screen.queryByTestId("menu-lista-limpar")).toBeNull();
    fireEvent.click(screen.getByTestId("menu-lista-desfazer-limpeza"));
    await waitFor(() =>
      expect(estado.post).toHaveBeenCalledWith(`/api/v1/conversations/${conversaDeExemplo.conversation.id}/limpar`, {
        desfazer: true,
      }),
    );
  });

  it("silenciada: Reativar notificações manda duracao null", async () => {
    montar({ silenciada_ate: "infinity" });
    expect(screen.queryByTestId("menu-lista-silenciar")).toBeNull();
    fireEvent.click(screen.getByTestId("menu-lista-reativar"));
    await waitFor(() =>
      expect(estado.post).toHaveBeenCalledWith(`/api/v1/conversations/${conversaDeExemplo.conversation.id}/silenciar`, {
        duracao: null,
      }),
    );
  });

  it("favoritar alterna", async () => {
    montar({ favorita: true });
    expect(screen.getByTestId("menu-lista-favorita")).toHaveTextContent("Remover dos favoritos");
    fireEvent.click(screen.getByTestId("menu-lista-favorita"));
    await waitFor(() =>
      expect(estado.post).toHaveBeenCalledWith(`/api/v1/conversations/${conversaDeExemplo.conversation.id}/favorita`, {
        favorita: false,
      }),
    );
  });

  it("arquivar confirma antes", async () => {
    montar();
    fireEvent.click(screen.getByTestId("menu-lista-arquivar"));
    expect(estado.arquivar).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId("confirmar-acao-do-menu"));
    expect(estado.arquivar).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: conversaDeExemplo.conversation.id }),
    );
  });

  it("Fechar conversa só na conversa aberta; Mais ações chama o pedido", () => {
    const onFecharConversa = vi.fn();
    const onMaisAcoes = vi.fn();
    montar({}, { estaAberta: true, onFecharConversa, onMaisAcoes });
    fireEvent.click(screen.getByTestId("menu-lista-fechar"));
    expect(onFecharConversa).toHaveBeenCalled();
  });

  it("Mais ações… pede o ⋯ da conversa", () => {
    const onMaisAcoes = vi.fn();
    montar({}, { onMaisAcoes });
    expect(screen.queryByTestId("menu-lista-fechar")).toBeNull();
    fireEvent.click(screen.getByTestId("menu-lista-mais-acoes"));
    expect(onMaisAcoes).toHaveBeenCalledWith(conversaDeExemplo.conversation.id);
  });
});
