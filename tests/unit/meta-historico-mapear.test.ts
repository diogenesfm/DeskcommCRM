import { describe, expect, it } from "vitest";

import { lerParteDoHistorico } from "@/lib/channels/meta/historico-mapear";
import { parseMetaWebhook } from "@/lib/channels/meta/webhook";

/**
 * Coexistência: o histórico do app (campo `history`) vira mensagens do passado.
 * Formato do payload: referência da Meta, webhooks/reference/history.
 */

const NOSSO = "5511300000000";
const CLIENTE = "5531998966398";

function valor(mensagens: unknown[], extra: Record<string, unknown> = {}) {
  return {
    messaging_product: "whatsapp",
    metadata: { display_phone_number: NOSSO, phone_number_id: "phone-1" },
    history: [
      {
        metadata: { phase: 1, chunk_order: 2, progress: 55 },
        threads: [{ id: CLIENTE, messages: mensagens, ...extra }],
      },
    ],
  };
}

const texto = (extra: Record<string, unknown> = {}) => ({
  from: CLIENTE,
  id: "wamid.1",
  timestamp: "1760000000",
  type: "text",
  text: { body: "Oi" },
  history_context: { status: "READ" },
  ...extra,
});

describe("parser: history e account_update", () => {
  const envelope = (field: string, value: Record<string, unknown>, id = "waba-1") => ({
    object: "whatsapp_business_account",
    entry: [{ id, changes: [{ field, value }] }],
  });

  it("entrega a parte inteira do histórico, com o número que a recebeu", () => {
    const v = valor([texto()]);
    expect(parseMetaWebhook(envelope("history", v))).toEqual([
      { kind: "history", wabaId: "waba-1", phoneNumberId: "phone-1", midia: false, valor: v },
    ]);
  });

  it("separa a entrega de mídia, que traz `messages` no lugar de `history`", () => {
    const v = { metadata: { phone_number_id: "phone-1" }, messages: [{ id: "wamid.1" }] };
    expect(parseMetaWebhook(envelope("history", v))[0]).toMatchObject({ kind: "history", midia: true });
  });

  it("lê a desconexão com o motivo, pelo WABA de `waba_info`", () => {
    const eventos = parseMetaWebhook(
      envelope(
        "account_update",
        {
          event: "PARTNER_REMOVED",
          waba_info: { waba_id: "waba-9", owner_business_id: "b" },
          disconnection_info: { reason: "PRIMARY_INACTIVITY", initiated_by: "SYSTEM" },
        },
        "waba-outro",
      ),
    );
    expect(eventos).toEqual([
      { kind: "account_update", wabaId: "waba-9", event: "PARTNER_REMOVED", motivo: "PRIMARY_INACTIVITY", por: "SYSTEM", quando: null },
    ]);
  });

  it("lê a volta sem detalhe, pelo WABA do entry", () => {
    expect(parseMetaWebhook(envelope("account_update", { event: "ACCOUNT_RECONNECTED" }))).toEqual([
      { kind: "account_update", wabaId: "waba-1", event: "ACCOUNT_RECONNECTED", motivo: null, por: null, quando: null },
    ]);
  });
});

describe("lerParteDoHistorico", () => {
  it("separa recebida de enviada e traz fase e progresso", () => {
    const parte = lerParteDoHistorico(
      valor([texto(), texto({ id: "wamid.2", from: NOSSO, text: { body: "Olá" }, history_context: { status: "DELIVERED" } })]),
    );
    expect(parte).toMatchObject({ progresso: 55, fase: 1, recusado: false });
    expect(parte.conversas).toHaveLength(1);
    expect(parte.conversas[0]).toMatchObject({ telefone: CLIENTE });
    expect(parte.conversas[0]!.mensagens).toMatchObject([
      { externalId: "wamid.1", saida: false, type: "text", body: "Oi", status: "delivered", sentAt: "2025-10-09T08:53:20.000Z" },
      { externalId: "wamid.2", saida: true, body: "Olá", status: "delivered" },
    ]);
  });

  it.each([
    ["READ", "read"],
    ["PLAYED", "read"],
    ["DELIVERED", "delivered"],
    ["SENT", "sent"],
    ["PENDING", "sent"],
    ["ERROR", "failed"],
    ["ALGO_NOVO", "sent"],
  ])("status %s da enviada vira %s", (meta, nosso) => {
    const p = lerParteDoHistorico(valor([texto({ from: NOSSO, history_context: { status: meta } })]));
    expect(p.conversas[0]!.mensagens[0]!.status).toBe(nosso);
  });

  it("reconhece o próprio número formatado e sem o nono dígito", () => {
    const v = valor([texto({ from: "5531998966398" })], { id: "5511988887777" });
    v.metadata.display_phone_number = "+55 31 9896-6398";
    expect(lerParteDoHistorico(v).conversas[0]!.mensagens[0]!.saida).toBe(true);
  });

  it("conversa sem `id` usa o telefone de quem escreveu", () => {
    const p = lerParteDoHistorico(valor([texto({ id: "wamid.2", from: NOSSO }), texto()], { id: undefined }));
    expect(p.conversas[0]!.telefone).toBe(CLIENTE);
  });

  it("conversa sem telefone nenhum fica de fora e é contada", () => {
    const p = lerParteDoHistorico(valor([texto({ from: undefined })], { id: undefined }));
    expect(p.conversas).toEqual([]);
    expect(p.ignoradas).toBe(1);
  });

  it("reação, edição, apagada e mensagem sem data não viram mensagem", () => {
    const p = lerParteDoHistorico(
      valor([
        texto({ id: "a", type: "reaction" }),
        texto({ id: "b", type: "edit" }),
        texto({ id: "c", type: "revoke" }),
        texto({ id: "d", timestamp: "x" }),
        texto({ id: "e" }),
      ]),
    );
    expect(p.conversas[0]!.mensagens.map((m) => m.externalId)).toEqual(["e"]);
    expect(p.ignoradas).toBe(4);
  });

  it("mídia omitida vira documento sem arquivo, sem texto inventado", () => {
    const p = lerParteDoHistorico(valor([texto({ type: "media_placeholder", text: undefined })]));
    expect(p.conversas[0]!.mensagens[0]).toMatchObject({
      type: "document",
      body: null,
      media: null,
      metadata: { raw_type: "media_placeholder", media_status: "nao_enviada" },
    });
  });

  it("tipo desconhecido vira texto e guarda o tipo cru", () => {
    const p = lerParteDoHistorico(valor([texto({ type: "poll", text: undefined })]));
    expect(p.conversas[0]!.mensagens[0]).toMatchObject({ type: "text", metadata: { raw_type: "poll" } });
  });

  it("recusa do dono do número", () => {
    const p = lerParteDoHistorico({
      metadata: { phone_number_id: "phone-1" },
      history: [{ errors: [{ code: 2593109, title: "x", message: "y" }] }],
    });
    expect(p).toMatchObject({ recusado: true, conversas: [] });
  });

  it("entrega de mídia traz o arquivo e a legenda", () => {
    const p = lerParteDoHistorico({
      metadata: { display_phone_number: NOSSO, phone_number_id: "phone-1" },
      messages: [
        { from: CLIENTE, id: "wamid.7", timestamp: "1760000000", type: "image", image: { id: "m-1", mime_type: "image/jpeg", caption: "foto" } },
      ],
    });
    expect(p.midias).toMatchObject([
      { externalId: "wamid.7", type: "image", body: "foto", media: { id: "m-1", mime: "image/jpeg" } },
    ]);
  });

  it("corpo estranho não derruba a leitura", () => {
    for (const v of [{}, { history: 3 }, { history: [null, { threads: "x" }, { threads: [null, { id: "1", messages: 2 }] }] }, { messages: [null] }]) {
      expect(() => lerParteDoHistorico(v)).not.toThrow();
    }
  });
});

it("id da Meta com letras não vira telefone de outra pessoa", () => {
  const v = valor([texto()], { id: "US.13491208655302741918" });
  expect(lerParteDoHistorico(v).conversas[0]!.telefone).toBe(CLIENTE);
  const semTelefone = valor([texto({ from: "US.13491208655302741918" })], { id: "US.13491208655302741918" });
  expect(lerParteDoHistorico(semTelefone).conversas).toEqual([]);
});

it("a hora do aviso da conta vem em segundos", () => {
  const [e] = parseMetaWebhook({
    object: "whatsapp_business_account",
    entry: [{ id: "w", time: 1760000000, changes: [{ field: "account_update", value: { event: "ACCOUNT_OFFBOARDED" } }] }],
  } as never);
  expect(e).toMatchObject({ quando: 1760000000000 });
});
