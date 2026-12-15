// @vitest-environment node
/**
 * O pedido de envio de uma ocorrência agendada: texto sai como sempre saiu;
 * mídia leva o arquivo e a legenda, e mídia sem legenda não manda corpo vazio.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/lib/atendimento/origem", () => ({ beginServiceAtOrigin: vi.fn() }));

import { entradaDoEnvio, type AgendamentoParaEnvio } from "./envio";

const base: AgendamentoParaEnvio = {
  id: "ag-1",
  organization_id: "org-1",
  contact_id: "ct-1",
  channel_session_id: "cs-1",
  created_by_user_id: "u-1",
  body: "*Oi*",
};

describe("entradaDoEnvio", () => {
  it("texto: igual ao envio de antes da mídia", () => {
    expect(entradaDoEnvio(base, "conv-1", "scheduled:ag-1")).toEqual({
      conversation_id: "conv-1",
      type: "text",
      body: "*Oi*",
      metadata: { source: "scheduled_message", scheduled_message_id: "ag-1", idempotency_key: "scheduled:ag-1" },
    });
  });

  it("imagem com legenda leva arquivo, MIME e legenda", () => {
    const r = entradaDoEnvio(
      { ...base, tipo: "image", media_url: "https://x/y.jpg", media_mime: "image/jpeg" },
      "conv-1",
      "k",
    );
    expect(r).toMatchObject({ type: "image", body: "*Oi*", media_url: "https://x/y.jpg", media_mime: "image/jpeg" });
  });

  it("vídeo sem legenda não manda corpo", () => {
    const r = entradaDoEnvio({ ...base, body: "", tipo: "video", media_storage_path: "org/conv/v.mp4" }, "conv-1", "k");
    expect(r).toMatchObject({ type: "video", media_storage_path: "org/conv/v.mp4" });
    expect("body" in r).toBe(false);
  });
});
