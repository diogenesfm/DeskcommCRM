import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/types/messaging";

/**
 * BUSCA DENTRO DA CONVERSA, NAS MENSAGENS JÁ CARREGADAS (extraída do PR #1793).
 *
 * O termo filtra o que está na tela — nunca vai ao servidor — e marca a bolha
 * inteira que bate. Aqui a `MessageBubble` é a REAL: o que se mede é a marca que
 * o atendente vê (`data-search-match` + o anel), não uma prop repassada.
 */

const estado = vi.hoisted(() => ({ mensagens: [] as unknown[], antigas: [] as unknown[][], buscas: 0, falha: false }));
const get = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({ apiClient: { get } }));
vi.mock("@/hooks/inbox/useMessagesRealtime", () => ({
  // `antigas` são as páginas que ainda não carregaram: cada pedido traz uma.
  useMessagesRealtime: () => {
    const [n, setN] = useState(0);
    return {
      data: { pages: [{ data: estado.mensagens }, ...estado.antigas.slice(0, n).map((data) => ({ data }))].reverse() },
      isLoading: false,
      isError: false,
      hasNextPage: n < estado.antigas.length,
      isFetchingNextPage: false,
      fetchNextPage: async () => {
        estado.buscas += 1;
        if (estado.falha) return { hasNextPage: true, isError: true };
        setN(estado.buscas);
        return { hasNextPage: estado.buscas < estado.antigas.length };
      },
      refetch: vi.fn(),
    };
  },
}));
vi.mock("@/hooks/inbox/useConversationNotes", () => ({ useConversationNotes: () => [] }));
vi.mock("@/hooks/inbox/usePassagensDaConversa", () => ({ usePassagensDaConversa: () => [] }));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useDeleteNote", () => ({ useDeleteNote: () => ({ mutate: vi.fn() }) }));
vi.mock("@/hooks/ai/useDebugToggle", () => ({ useDebugToggle: () => ({ enabled: false }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ role: "agent" }),
  useUser: () => ({ id: "u-1" }),
}));
vi.mock("@/hooks/inbox/useMensagensFavoritas", () => ({
  useMensagensFavoritas: () => ({ itens: [], alternar: vi.fn() }),
}));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));
vi.mock("@/components/inbox/NoteCard", () => ({ NoteCard: () => null }));
vi.mock("@/components/inbox/PassagemCard", () => ({ PassagemCard: () => null }));

import { ChatThread } from "@/components/inbox/ChatThread";

function msg(id: string, body: string, over: Partial<Message> = {}): Message {
  return {
    id,
    organization_id: "o1",
    conversation_id: "c-1",
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: null,
    type: "text",
    direction: "inbound",
    status: "delivered",
    ack: null,
    error_code: null,
    error_message: null,
    body,
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: null,
    sent_by_user_id: null,
    sent_at: "2026-09-24T12:00:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: null,
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-09-24T12:00:00.000Z",
    ...over,
  } as Message;
}

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);
const rolar = vi.fn();
const original = Element.prototype.scrollIntoView;

/** Os corpos das bolhas marcadas pela busca, em ordem. */
function marcadas(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-search-match="true"]')].map(
    (el) => el.querySelector('[data-testid="message-bubble"]')?.textContent ?? "",
  );
}

describe("ChatThread: busca nas mensagens carregadas", () => {
  beforeEach(() => {
    qc = new QueryClient();
    rolar.mockClear();
    get.mockClear();
    estado.antigas = [];
    estado.buscas = 0;
    estado.falha = false;
    Element.prototype.scrollIntoView = rolar;
    estado.mensagens = [
      msg("m-1", "Qual o valor do BOLETO?"),
      msg("m-2", "Bom dia"),
      msg("m-3", "segue o boleto", { direction: "outbound" }),
      msg("m-4", "boleto apagado", { revoked_at: "2026-09-24T12:05:00.000Z" }),
      msg("m-5", "boleto oculto", { metadata: { crm_hidden_at: "2026-09-24T12:06:00.000Z" } }),
    ];
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });

  it("marca só as bolhas visíveis que contêm o termo, sem diferenciar maiúsculas", () => {
    const { container } = render(<ChatThread conversationId="c-1" searchTerm="  Boleto " />, {
      wrapper,
    });
    const achadas = marcadas(container);
    expect(achadas).toHaveLength(2);
    expect(achadas[0]).toContain("Qual o valor do BOLETO?");
    expect(achadas[1]).toContain("segue o boleto");
    // O anel é o que o atendente enxerga; o atributo sozinho não pinta nada.
    const bolha = container.querySelector('[data-search-match="true"] [data-testid="message-bubble"]');
    expect(bolha?.className).toContain("ring-2");
    // A marca é só sobre o que já está carregado: quem consulta é `BuscaNaConversa`.
    expect(get).not.toHaveBeenCalled();
  });

  it("leva a primeira ocorrência ao campo de visão", () => {
    render(<ChatThread conversationId="c-1" searchTerm="boleto" />, { wrapper });
    const alvos = rolar.mock.contexts as Element[];
    expect(alvos.some((el) => el.getAttribute("data-search-match") === "true")).toBe(true);
  });

  it("termo sem ocorrência e termo vazio não marcam nada", () => {
    const { container, rerender } = render(
      <ChatThread conversationId="c-1" searchTerm="pix" />,
      { wrapper },
    );
    expect(marcadas(container)).toEqual([]);

    rerender(<ChatThread conversationId="c-1" searchTerm="   " />);
    expect(marcadas(container)).toEqual([]);
    expect(container.querySelectorAll('[data-testid="message-bubble"]').length).toBeGreaterThan(0);
  });

  it("acha a mensagem com acento digitando SEM acento — e com acento também (#4411)", () => {
    estado.mensagens = [
      msg("m-1", "Pode mandar o orçamento?"),
      msg("m-2", "Orçamento enviado, chefe"),
      msg("m-3", "boleto em anexo"),
    ];

    // O defeito: `toLocaleLowerCase` dobra caixa, não acento — `orcamento` não
    // achava "orçamento". As duas grafias têm de devolver o MESMO conjunto.
    const { container: semAcento } = render(
      <ChatThread conversationId="c-1" searchTerm="orcamento" />,
      { wrapper },
    );
    const achadasSemAcento = marcadas(semAcento);
    expect(achadasSemAcento).toHaveLength(2);
    expect(achadasSemAcento[0]).toContain("Pode mandar o orçamento?");

    // Quem digita COM acento continua achando o que já achava: o conserto não
    // pode trocar um buraco por outro.
    const { container: comAcento } = render(
      <ChatThread conversationId="c-1" searchTerm="orçamento" />,
      { wrapper },
    );
    expect(marcadas(comAcento)).toEqual(achadasSemAcento);
  });

  it("marca com todas as palavras em qualquer ordem, como a busca do servidor", () => {
    const { container } = render(<ChatThread conversationId="c-1" searchTerm="boleto valor" />, { wrapper });
    expect(marcadas(container)).toHaveLength(1);
  });

  it("salta até um resultado que ainda não carregou, uma vez por pedido", async () => {
    estado.antigas = [...Array.from({ length: 14 }, (_, i) => [msg(`v-${i}`, "conversa")]), [msg("alvo", "boleto antigo")]];
    const { container, rerender } = render(
      <ChatThread conversationId="c-1" searchTerm="boleto" irPara={{ id: "alvo", vez: 1 }} />,
      { wrapper },
    );
    const alvo = () => container.querySelector('[data-message-id="alvo"]');
    await waitFor(() => expect(rolar.mock.contexts).toContain(alvo()), { timeout: 12_000 });
    expect(alvo()).not.toBeNull();
    // Mais longe que o teto da citada (10 páginas): o servidor garantiu que ela existe.
    expect(estado.buscas).toBe(15);

    rolar.mockClear();
    rerender(<ChatThread conversationId="c-1" searchTerm="boleto" irPara={{ id: "alvo", vez: 1 }} />);
    expect(rolar.mock.contexts).not.toContain(alvo());
    rerender(<ChatThread conversationId="c-1" searchTerm="boleto" irPara={{ id: "alvo", vez: 2 }} />);
    await waitFor(() => expect(rolar.mock.contexts).toContain(alvo()));
  });

  it("fechar a busca no meio do carregamento cancela o salto", async () => {
    estado.antigas = Array.from({ length: 30 }, (_, i) => [msg(`v-${i}`, "conversa")]);
    const { rerender } = render(
      <ChatThread conversationId="c-1" searchTerm="boleto" irPara={{ id: "alvo", vez: 1 }} />,
      { wrapper },
    );
    await waitFor(() => expect(estado.buscas).toBeGreaterThan(0));
    rerender(<ChatThread conversationId="c-1" searchTerm="" irPara={null} />);
    const paginas = estado.buscas;
    await new Promise((r) => setTimeout(r, 900));
    expect(estado.buscas).toBe(paginas);
  });

  it("falha na leitura para o salto, em vez de repetir o erro página a página", async () => {
    estado.falha = true;
    estado.antigas = [[msg("alvo", "boleto")]];
    render(<ChatThread conversationId="c-1" searchTerm="boleto" irPara={{ id: "alvo", vez: 1 }} />, { wrapper });
    await waitFor(() => expect(estado.buscas).toBe(1));
    await new Promise((r) => setTimeout(r, 600));
    expect(estado.buscas).toBe(1);
  });

  it("aberta já na busca, fechar a busca não leva ao fim da conversa", () => {
    const tela = (termo: string) => <ChatThread conversationId="c-1" searchTerm={termo} />;
    const { rerender } = render(tela("boleto"), { wrapper });
    rolar.mockClear();
    rerender(tela(""));
    expect(rolar).not.toHaveBeenCalled();
  });
});
