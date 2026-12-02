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

function admin(): SupabaseClient {
  return {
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
  vi.mocked(sendMessageHandler).mockReset();
  vi.mocked(sendMessageHandler).mockResolvedValue({ id: "msg-1", status: "queued" } as never);
});

describe("mensagem agendada com anexo", () => {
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
});
