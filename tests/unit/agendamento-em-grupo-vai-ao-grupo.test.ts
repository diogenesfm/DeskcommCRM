/**
 * Mensagem agendada num GRUPO sai no grupo (14/12/2026).
 *
 * O defeito: o envio abria atendimento pelo CONTATO do agendamento. Num grupo,
 * esse contato é só o "dono" do chat, sem telefone: nascia uma conversa
 * individual nova e o envio falhava com "O contato não tem telefone para receber
 * a mensagem". E, depois disso, a escolha da conversa conectada (a mais recente
 * do contato) podia preferir essa conversa individual à do grupo.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { beginServiceAtOrigin } from "@/lib/atendimento/origem";
import { encaminharAgendamento, type AgendamentoParaEnvio } from "@/lib/agendamento-mensagem/envio";
import { resolverConversaConectada } from "@/lib/agendamento-mensagem/sessao-do-contato";

vi.mock("@/lib/atendimento/origem", () => ({
  beginServiceAtOrigin: vi.fn(async () => ({ conversation_id: "conversa-individual-nova" })),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));

const ag: AgendamentoParaEnvio = {
  id: "bc1ce1c4-ae07-4649-93b6-ee9e027d2d3b",
  organization_id: "org-1",
  contact_id: "contato-do-grupo",
  conversation_id: "conversa-do-grupo",
  channel_session_id: "sessao-1",
  created_by_user_id: "user-1",
  body: "Bom dia pessoal tudo bem?",
};

/** Nenhuma mensagem deste agendamento existe ainda. */
const leitura = { select: () => leitura, eq: () => leitura, maybeSingle: async () => ({ data: null, error: null }) };
const semEnvioAnterior = { from: () => leitura } as unknown as SupabaseClient;

beforeEach(() => {
  vi.mocked(beginServiceAtOrigin).mockClear();
  vi.mocked(sendMessageHandler).mockReset();
  vi.mocked(sendMessageHandler).mockResolvedValue({ id: "msg-1", status: "queued" } as never);
});

describe("envio do agendamento", () => {
  it("⭐ em grupo, vai à conversa do grupo, sem abrir atendimento pelo contato", async () => {
    const desfecho = await encaminharAgendamento(semEnvioAnterior, { ...ag, conversa_de_grupo: true });
    expect(desfecho).toEqual({ desfecho: "encaminhada", message_id: "msg-1" });
    expect(beginServiceAtOrigin).not.toHaveBeenCalled();
    const [, ctx, input] = vi.mocked(sendMessageHandler).mock.calls[0]!;
    expect(input).toMatchObject({ conversation_id: "conversa-do-grupo", type: "text" });
    expect((ctx as { serviceBoundary?: unknown }).serviceBoundary).toBeUndefined();
  });

  it("leva quem agendou: o modo de teste do canal e o reenvio dependem disso", async () => {
    await encaminharAgendamento(semEnvioAnterior, ag);
    const [, ctx, input] = vi.mocked(sendMessageHandler).mock.calls[0]!;
    expect(ctx.agendadoPorPessoa).toBe("user-1");
    expect(input.metadata).toMatchObject({ source: "scheduled_message", scheduled_by_user_id: "user-1" });
  });

  it("individual segue como sempre: atendimento aberto pelo contato", async () => {
    await encaminharAgendamento(semEnvioAnterior, ag);
    expect(beginServiceAtOrigin).toHaveBeenCalledOnce();
    expect(vi.mocked(sendMessageHandler).mock.calls[0]![2]).toMatchObject({ conversation_id: "conversa-individual-nova" });
  });
});

function adminComConversas(conversas: Array<Record<string, unknown>>) {
  return {
    from(tabela: string) {
      const q: Record<string, unknown> = {};
      Object.assign(q, {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: { phone_number: "556293436941" }, error: null }),
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve({ data: tabela === "conversations" ? conversas : [], error: null }).then(ok),
      });
      return q;
    },
  } as unknown as SupabaseClient;
}

describe("escolha da conversa do agendamento", () => {
  const grupo = {
    id: "conversa-do-grupo",
    channel_session_id: "sessao-1",
    is_group: true,
    group_chat_id: "120363414306098963@g.us",
    last_inbound_at: "2026-12-11T12:02:00Z",
    created_at: "2026-12-11T12:02:00Z",
    channel_sessions: { status: "WORKING", phone_number: "556293436941" },
  };
  // A conversa individual que o defeito criou, mais NOVA que a do grupo.
  const sobra = {
    id: "conversa-individual-nova",
    channel_session_id: "sessao-1",
    is_group: false,
    group_chat_id: null,
    last_inbound_at: null,
    created_at: "2026-12-14T12:00:00Z",
    channel_sessions: { status: "WORKING", phone_number: "556293436941" },
  };

  it("⭐ agendamento de grupo fica no grupo, mesmo com uma conversa individual mais recente", async () => {
    const escolha = await resolverConversaConectada(adminComConversas([grupo, sobra]), "org-1", "contato-do-grupo", "sessao-1", "conversa-do-grupo");
    expect(escolha).toEqual({ conversation_id: "conversa-do-grupo", channel_session_id: "sessao-1", is_group: true });
  });

  it("agendamento individual nunca cai num grupo", async () => {
    const escolha = await resolverConversaConectada(
      adminComConversas([grupo, { ...sobra, id: "conversa-individual" }]),
      "org-1",
      "contato-do-grupo",
      "sessao-1",
      "conversa-individual",
    );
    expect(escolha).toEqual({ conversation_id: "conversa-individual", channel_session_id: "sessao-1" });
  });
});
