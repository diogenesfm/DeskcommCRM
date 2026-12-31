// @vitest-environment node
/**
 * Mensagem agendada com anexo (aviso à equipe, migration 9517): o anexo sai da
 * pasta de avisos, é copiado para a pasta da conversa e vai ao envio como mídia.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { encaminharAgendamento, type AgendamentoParaEnvio } from "@/lib/agendamento-mensagem/envio";

vi.mock("@/lib/atendimento/origem", () => ({
  beginServiceAtOrigin: vi.fn(async () => ({ conversation_id: "conv-1" })),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
let copias: Array<[string, string]>;
let erroDaCopia: { message: string } | null;
/** O que já existe em `messages`, por id: mensagem em fila de uma rodada anterior ou desta. */
let naFila: Record<string, { metadata: Record<string, unknown> }>;
let viraramFalha: Array<{ id: unknown; patch: Record<string, unknown> }>;

function admin(): SupabaseClient {
  return {
    from: () => {
      let id: unknown;
      let patch: Record<string, unknown> | null = null;
      const q = {
        select: () => q,
        update: (p: Record<string, unknown>) => ((patch = p), q),
        eq: (c: string, v: unknown) => (c === "id" && (id = v), q),
        maybeSingle: async () => {
          const linha = naFila[String(id)];
          if (linha && patch) viraramFalha.push({ id, patch });
          return { data: linha ? { id, ...linha } : null, error: null };
        },
      };
      return q;
    },
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe("whatsapp-media");
        return {
          copy: async (de: string, para: string) => {
            copias.push([de, para]);
            return { data: erroDaCopia ? null : { path: para }, error: erroDaCopia };
          },
        };
      },
    },
  } as unknown as SupabaseClient;
}

const base: AgendamentoParaEnvio = {
  id: "ag-1",
  organization_id: ORG,
  contact_id: "contato-1",
  channel_session_id: "sessao-1",
  created_by_user_id: "user-1",
  body: "Olá, Ana!",
};

beforeEach(() => {
  copias = [];
  erroDaCopia = null;
  naFila = {};
  viraramFalha = [];
  vi.mocked(sendMessageHandler).mockReset();
  vi.mocked(sendMessageHandler).mockResolvedValue({ id: "msg-1", status: "queued" } as never);
});

describe("mensagem agendada com anexo", () => {
  it("⭐ a rodada anterior caiu no meio: a mensagem em voo não sai de novo", async () => {
    naFila = { "ag-1": { metadata: {} } };
    expect(await encaminharAgendamento(admin(), base)).toEqual({ desfecho: "falhou", motivo: "envio_recusado", message_id: "ag-1" });
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(viraramFalha).toEqual([{ id: "ag-1", patch: { status: "failed", error_code: "send_timeout", error_message: "" } }]);
  });

  it("⭐ outra rodada assumiu entre um anexo e outro: esta para", async () => {
    const anexo = { path: `${ORG}/avisos/y.pdf`, tipo: "document" as const, mime: "application/pdf", nome: "y.pdf", tamanho: 10 };
    const posse = [true, false];
    const r = await encaminharAgendamento(
      admin(),
      { ...base, midia_path: `${ORG}/avisos/x.jpg`, midia_tipo: "image", midia_mime: "image/jpeg", anexos_extras: [anexo] },
      async () => posse.shift() ?? false,
    );
    expect(r).toEqual({ desfecho: "trava_perdida" });
    expect(sendMessageHandler).toHaveBeenCalledOnce();
  });

  it("anexo com o número fora do ar vira falha para tentar de novo; o texto espera na fila", async () => {
    naFila = { "msg-1": { metadata: { queued_reason: "channel_session_not_working" } } };
    const imagem = { ...base, midia_path: `${ORG}/avisos/x.jpg`, midia_tipo: "image" as const, midia_mime: "image/jpeg" };
    expect(await encaminharAgendamento(admin(), imagem)).toMatchObject({ desfecho: "falhou", message_id: "msg-1" });
    expect(viraramFalha[0]!.patch).toMatchObject({ status: "failed", metadata: { falha_de_envio: { nao_chegou: true } } });
    expect(await encaminharAgendamento(admin(), base)).toEqual({ desfecho: "encaminhada", message_id: "msg-1" });
  });

  it("sem anexo continua mandando texto", async () => {
    await encaminharAgendamento(admin(), base);
    expect(copias).toEqual([]);
    expect(vi.mocked(sendMessageHandler).mock.calls[0]?.[2]).toMatchObject({ type: "text", body: "Olá, Ana!" });
  });

  it("imagem: copia para a conversa e manda o texto como legenda", async () => {
    const r = await encaminharAgendamento(admin(), {
      ...base,
      midia_path: `${ORG}/avisos/x.jpg`,
      midia_tipo: "image",
      midia_mime: "image/jpeg",
      midia_nome: "agenda.jpg",
      midia_tamanho: 1234,
    });
    expect(r).toEqual({ desfecho: "encaminhada", message_id: "msg-1" });
    expect(copias).toEqual([[`${ORG}/avisos/x.jpg`, `${ORG}/conv-1/out-aviso-ag-1.jpg`]]);
    expect(vi.mocked(sendMessageHandler).mock.calls[0]?.[2]).toMatchObject({
      type: "image",
      body: "Olá, Ana!",
      media_storage_path: `${ORG}/conv-1/out-aviso-ag-1.jpg`,
      media_mime: "image/jpeg",
      media_filename: "agenda.jpg",
      media_size_bytes: 1234,
    });
  });

  it("voz: sai sem legenda", async () => {
    await encaminharAgendamento(admin(), {
      ...base,
      body: "",
      midia_path: `${ORG}/avisos/v.ogg`,
      midia_tipo: "audio",
      midia_mime: "audio/ogg",
      como_voz: true,
    });
    const input = vi.mocked(sendMessageHandler).mock.calls[0]?.[2];
    expect(input).toMatchObject({ type: "audio", media_storage_path: `${ORG}/conv-1/out-aviso-ag-1.ogg` });
    expect(input).not.toHaveProperty("body");
  });

  it("cópia já feita numa rodada anterior conta como pronta", async () => {
    erroDaCopia = { message: "The resource already exists" };
    const r = await encaminharAgendamento(admin(), { ...base, midia_path: `${ORG}/avisos/x.pdf`, midia_tipo: "document" });
    expect(r.desfecho).toBe("encaminhada");
  });

  it("original sumido: falha sem enviar", async () => {
    erroDaCopia = { message: "Object not found" };
    const r = await encaminharAgendamento(admin(), { ...base, midia_path: `${ORG}/avisos/x.pdf`, midia_tipo: "document" });
    expect(r).toEqual({ desfecho: "falhou", motivo: "midia_indisponivel" });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("anexo fora da pasta de avisos da empresa não é copiado", async () => {
    const r = await encaminharAgendamento(admin(), { ...base, midia_path: `outra-org/avisos/x.pdf`, midia_tipo: "document" });
    expect(r).toEqual({ desfecho: "falhou", motivo: "midia_indisponivel" });
    expect(copias).toEqual([]);
  });

  it("⭐ vários anexos: uma mensagem por arquivo, texto só no primeiro que aceita, ids que se repetem na nova rodada", async () => {
    const extra = (nome: string, tipo: "image" | "document") => ({ path: `${ORG}/avisos/${nome}`, tipo, mime: "x/y", nome, tamanho: 9 });
    const ag: AgendamentoParaEnvio = {
      ...base,
      midia_path: `${ORG}/avisos/v.ogg`,
      midia_tipo: "audio",
      midia_mime: "audio/ogg",
      anexos_extras: [extra("a.jpg", "image"), extra("b.pdf", "document")],
    };
    await encaminharAgendamento(admin(), ag);
    await encaminharAgendamento(admin(), ag);
    const chamadas = vi.mocked(sendMessageHandler).mock.calls;
    expect(chamadas.slice(0, 3).map((c) => [c[2].type, c[2].body])).toEqual([["audio", undefined], ["image", "Olá, Ana!"], ["document", undefined]]);
    const ids = chamadas.map((c) => c[1].internalMessageId);
    expect(new Set(ids.slice(0, 3)).size).toBe(3);
    expect(ids[0]).toBe("ag-1");
    expect(ids.slice(3)).toEqual(ids.slice(0, 3));
  });

  it("um dos arquivos sumiu: nada sai, para o cliente não receber metade", async () => {
    erroDaCopia = { message: "Object not found" };
    const r = await encaminharAgendamento(admin(), {
      ...base,
      midia_path: `${ORG}/avisos/a.jpg`,
      midia_tipo: "image",
      anexos_extras: [{ path: "outra-org/avisos/b.jpg", tipo: "image", mime: "image/jpeg", tamanho: 1 }],
    });
    expect(r).toEqual({ desfecho: "falhou", motivo: "midia_indisponivel" });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });
});
