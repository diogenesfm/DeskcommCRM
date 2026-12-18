/**
 * O GESTO DO MENU NA LINHA (docs/specs/menu-do-botao-direito.md): clique
 * direito e toque longo pedem o menu no ponto do gesto; sem `onPedirMenu` a
 * linha deixa o navegador mostrar o menu dele. E os dois ícones por pessoa.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConversationListItem, TOQUE_LONGO_MS } from "./ConversationListItem";
import { conversaDeExemplo } from "./__fixtures__/conversa";

const linha = () => document.querySelector<HTMLButtonElement>("[data-conversation-id]")!;

afterEach(() => vi.useRealTimers());

describe("ConversationListItem — menu do botão direito", () => {
  it("clique direito pede o menu no ponto e cala o menu do navegador", () => {
    const onPedirMenu = vi.fn();
    render(<ConversationListItem {...conversaDeExemplo.props} conversation={conversaDeExemplo.conversation} onPedirMenu={onPedirMenu} />);
    const naoCancelado = fireEvent.contextMenu(linha(), { clientX: 40, clientY: 90 });
    expect(naoCancelado).toBe(false);
    expect(onPedirMenu).toHaveBeenCalledWith(conversaDeExemplo.conversation.id, 40, 90);
  });

  it("sem onPedirMenu o navegador mostra o menu dele", () => {
    render(<ConversationListItem {...conversaDeExemplo.props} conversation={conversaDeExemplo.conversation} />);
    expect(fireEvent.contextMenu(linha())).toBe(true);
  });

  it("toque longo pede o menu e o clique de soltar não abre a conversa", () => {
    vi.useFakeTimers();
    const onPedirMenu = vi.fn();
    const onSelect = vi.fn();
    render(
      <ConversationListItem
        {...conversaDeExemplo.props}
        conversation={conversaDeExemplo.conversation}
        onSelect={onSelect}
        onPedirMenu={onPedirMenu}
      />,
    );
    fireEvent.touchStart(linha(), { touches: [{ clientX: 10, clientY: 20 }] });
    act(() => vi.advanceTimersByTime(TOQUE_LONGO_MS));
    expect(onPedirMenu).toHaveBeenCalledWith(conversaDeExemplo.conversation.id, 10, 20);
    fireEvent.click(linha());
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(linha());
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("toque curto ou arrastado não pede o menu", () => {
    vi.useFakeTimers();
    const onPedirMenu = vi.fn();
    render(<ConversationListItem {...conversaDeExemplo.props} conversation={conversaDeExemplo.conversation} onPedirMenu={onPedirMenu} />);
    fireEvent.touchStart(linha(), { touches: [{ clientX: 10, clientY: 20 }] });
    fireEvent.touchMove(linha());
    act(() => vi.advanceTimersByTime(TOQUE_LONGO_MS * 2));
    expect(onPedirMenu).not.toHaveBeenCalled();
  });

  it("favorita e silenciada aparecem como ícones; silêncio vencido não", () => {
    const { rerender } = render(
      <ConversationListItem
        {...conversaDeExemplo.props}
        conversation={{ ...conversaDeExemplo.conversation, favorita: true, silenciada_ate: "infinity" }}
      />,
    );
    expect(screen.getByTestId("conversa-favorita")).toBeInTheDocument();
    expect(screen.getByTestId("conversa-silenciada")).toBeInTheDocument();
    rerender(
      <ConversationListItem
        {...conversaDeExemplo.props}
        conversation={{ ...conversaDeExemplo.conversation, favorita: false, silenciada_ate: "2020-01-01T00:00:00Z" }}
      />,
    );
    expect(screen.queryByTestId("conversa-favorita")).toBeNull();
    expect(screen.queryByTestId("conversa-silenciada")).toBeNull();
  });
});
