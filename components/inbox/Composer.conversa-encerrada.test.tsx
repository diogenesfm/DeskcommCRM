/**
 * A CONVERSA ENCERRADA E A FALHA QUE CHEGA TARDE.
 *
 *  1. conversa encerrada: o campo travado diz por quê e oferece reabrir (antes o
 *     clique na caixa não fazia nada e parecia defeito);
 *  2. sem permissão de reabrir, a faixa avisa e não oferece o botão;
 *  3. a caixa que sai da tela entrega o que estava escrito à conversa DELA;
 *  4. o envio que falha com a caixa já fora da tela devolve o texto à conversa
 *     em que foi escrito; com a caixa na tela, não duplica.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render as renderizar, screen } from "@testing-library/react";
import type { ReactElement } from "react";

const { enviar, opcoes } = vi.hoisted(() => ({
  enviar: vi.fn(),
  opcoes: { atual: undefined as { aoFalhar?: (args: object) => void } | undefined },
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: (o?: { aoFalhar?: (args: object) => void }) => {
    opcoes.atual = o;
    return { mutate: enviar, isPending: false };
  },
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({ useCreateNote: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({ useUploadMedia: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock("@/hooks/inbox/useRascunhoAssistido", () => ({
  useRascunhoAssistido: () => ({ sugestao: null, invalidar: () => {} }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({ useMessageTemplates: () => ({ data: [] }),
  useGruposDeRespostas: () => ({ data: [] }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/inbox/useParticipantesDoGrupo", () => ({ useParticipantesDoGrupo: () => ({ data: [] }) }));
vi.mock("@/components/inbox/composer/DraftReplyButton", () => ({ DraftReplyButton: () => null }));
vi.mock("@/components/inbox/composer/BarraDeRecursos", () => ({ BarraDeRecursos: () => null }));
vi.mock("@/components/inbox/composer/AudioRecorder", () => ({ AudioRecorder: () => null }));

import { Composer } from "./Composer";

const render = (tela: ReactElement) =>
  renderizar(<QueryClientProvider client={new QueryClient()}>{tela}</QueryClientProvider>);
const campo = () => screen.getByRole("textbox", { name: "Mensagem" });

beforeEach(() => {
  enviar.mockReset();
  opcoes.atual = undefined;
});

describe("a conversa encerrada", () => {
  it("diz por que o campo está travado e reabre pelo botão da própria caixa", () => {
    const onReabrir = vi.fn();
    render(<Composer conversationId="a" disabled onReabrir={onReabrir} />);
    expect(campo()).toBeDisabled();
    expect(screen.getByTestId("aviso-encerrada")).toHaveTextContent("Esta conversa está encerrada");
    fireEvent.click(screen.getByRole("button", { name: "Reabrir e responder" }));
    expect(onReabrir).toHaveBeenCalledTimes(1);
  });

  it("sem permissão de reabrir, avisa e não oferece o botão", () => {
    render(<Composer conversationId="a" disabled />);
    expect(screen.getByTestId("aviso-encerrada")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reabrir e responder" })).toBeNull();
  });

  it("CONTROLE: conversa aberta não mostra a faixa e aceita texto", () => {
    render(<Composer conversationId="a" onReabrir={vi.fn()} />);
    expect(screen.queryByTestId("aviso-encerrada")).toBeNull();
    expect(campo()).toBeEnabled();
  });
});

describe("a caixa que sai da tela", () => {
  it("entrega o que estava escrito com o id da conversa dela", () => {
    const onDesmontar = vi.fn();
    const { unmount } = render(<Composer conversationId="a" onDesmontar={onDesmontar} />);
    fireEvent.change(campo(), { target: { value: "só para A" } });
    unmount();
    expect(onDesmontar).toHaveBeenLastCalledWith("a", expect.objectContaining({ texto: "só para A", modo: "reply" }));
  });

  it("devolve à conversa de origem o envio que falhou depois da troca, e só nesse caso", () => {
    const onNaoEnviado = vi.fn();
    const { unmount } = render(<Composer conversationId="a" onNaoEnviado={onNaoEnviado} />);
    fireEvent.change(campo(), { target: { value: "para A" } });
    fireEvent.keyDown(campo(), { key: "Enter", ctrlKey: true });
    const args = enviar.mock.calls[0]![0] as object;
    act(() => opcoes.atual?.aoFalhar?.(args));
    expect(onNaoEnviado).not.toHaveBeenCalled();
    unmount();
    opcoes.atual?.aoFalhar?.(args);
    expect(onNaoEnviado).toHaveBeenCalledWith("a", expect.objectContaining({ texto: "para A", modo: "reply" }));
  });
});
