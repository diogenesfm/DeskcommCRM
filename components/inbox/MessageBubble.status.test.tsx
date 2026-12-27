import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { MessageBubble } from "./MessageBubble";
import type { Message } from "@/lib/types/messaging";

function msg(over: Partial<Message>): Message {
  return {
    id: "m1", organization_id: "org1", conversation_id: "c1", channel_session_id: "s1", contact_id: "ct1", external_id: null,
    type: "text", direction: "inbound", status: "delivered", ack: null, error_code: null, error_message: null, body: "Quanto custa?",
    media_url: null, media_mime: null, media_size_bytes: null, media_storage_path: null, sent_via: "external_device", sent_by_user_id: null,
    sent_at: "2026-12-26T12:00:00.000Z", delivered_at: null, read_at: null, metadata: {}, edited_at: null, revoked_at: null,
    reply_to_message_id: null, created_at: "2026-12-26T12:00:00.000Z", ...over,
  };
}
const MINIATURA = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD=";

describe("MessageBubble: resposta a um status e citação sem original", () => {
  it("mostra que respondeu ao status, com miniatura e legenda", () => {
    render(<MessageBubble message={msg({ metadata: { resposta_ao_status: { tipo: "video", legenda: "Limpeza de pele", miniatura: MINIATURA } } })} />);
    expect(screen.getByText("Respondeu ao seu status")).toBeInTheDocument();
    expect(screen.getByText("Vídeo: Limpeza de pele")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Miniatura do status" })).toHaveAttribute("src", MINIATURA);
    expect(screen.getByText("Quanto custa?")).toBeInTheDocument();
  });

  it("resposta da equipe a um status diz que o status é do cliente", () => {
    render(<MessageBubble message={msg({ direction: "outbound", metadata: { resposta_ao_status: { tipo: "outro" } } })} />);
    expect(screen.getByText("Resposta ao status do cliente")).toBeInTheDocument();
  });

  it("citação de mensagem que não está no CRM mostra o texto que veio junto", () => {
    render(<MessageBubble message={msg({ metadata: { reply_to_body: "Orçamento de R$ 100" } })} />);
    expect(screen.getByText("Orçamento de R$ 100")).toBeInTheDocument();
  });

  it("mensagem apagada não mostra nem o status nem a citação", () => {
    render(<MessageBubble message={msg({ revoked_at: "2026-12-26T13:00:00.000Z", metadata: { reply_to_body: "segredo", resposta_ao_status: { tipo: "imagem", legenda: "x" } } })} />);
    expect(screen.queryByText("segredo")).toBeNull();
    expect(screen.queryByTestId("status-respondido")).toBeNull();
  });
});
