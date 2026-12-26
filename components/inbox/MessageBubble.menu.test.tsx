import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import type { Message } from "@/lib/types/messaging";

import { MessageBubble } from "./MessageBubble";

/** O menu no botão direito, copiar texto e a estrela (docs/specs/acoes-da-mensagem.md). */
const message = {
  id: "m1", type: "text", body: "veja https://exemplo.com", direction: "inbound", status: "sent",
  sent_at: "2026-09-08T12:00:00Z", created_at: "2026-09-08T12:00:00Z",
  sent_via: "external_device", metadata: {},
} as Message;

afterEach(() => vi.restoreAllMocks());

it("o botão direito abre o menu da mensagem no lugar do menu do navegador", () => {
  render(<MessageBubble message={message} onResponder={vi.fn()} />);
  const passou = fireEvent.contextMenu(screen.getByTestId("message-bubble"));
  expect(passou).toBe(false);
  expect(screen.getByRole("menuitem", { name: "Copiar texto" })).toBeInTheDocument();
});

it("com texto selecionado ou em cima de um link, o menu é o do navegador", () => {
  render(<MessageBubble message={message} onResponder={vi.fn()} />);
  expect(fireEvent.contextMenu(screen.getByRole("link"))).toBe(true);
  vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "veja" } as Selection);
  expect(fireEvent.contextMenu(screen.getByTestId("message-bubble"))).toBe(true);
  expect(screen.queryByRole("menuitem")).toBeNull();
});

it("favoritar pede a estrela, e quem já tem pede para tirar", async () => {
  const user = userEvent.setup();
  const onFavoritar = vi.fn();
  const { rerender } = render(<MessageBubble message={message} onFavoritar={onFavoritar} />);
  expect(screen.queryByTestId("estrela-da-mensagem")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Opções da mensagem" }));
  await user.click(screen.getByRole("menuitem", { name: "Favoritar mensagem" }));
  expect(onFavoritar).toHaveBeenLastCalledWith(true);

  rerender(<MessageBubble message={message} favorita onFavoritar={onFavoritar} />);
  expect(screen.getByTestId("estrela-da-mensagem")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Opções da mensagem" }));
  await user.click(screen.getByRole("menuitem", { name: "Remover dos favoritos" }));
  expect(onFavoritar).toHaveBeenLastCalledWith(false);
});

it("mensagem apagada não tem copiar, favoritar nem estrela", () => {
  render(
    <MessageBubble message={{ ...message, revoked_at: "2026-09-08T13:00:00Z" } as Message} favorita onFavoritar={vi.fn()} />,
  );
  expect(screen.queryByRole("button", { name: "Opções da mensagem" })).toBeNull();
  expect(screen.queryByTestId("estrela-da-mensagem")).toBeNull();
});
