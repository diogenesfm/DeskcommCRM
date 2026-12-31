/**
 * A mensagem agendada que falhou: até 2 novas tentativas, 3 minutos entre elas, na
 * mesma linha; sem sucesso, quem agendou é avisado UMA vez. O dublê guarda estado,
 * porque o que se mede é a sequência: esperar, travar, enviar, contar, avisar.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Linha = Record<string, unknown>;
const st = vi.hoisted(() => ({
  tabelas: {} as Record<string, Array<Record<string, unknown>>>,
  relogio: 0,
  podeResponder: true,
  envio: { desfecho: "falhou", motivo: "midia_indisponivel" } as Record<string, unknown>,
  push: vi.fn(async (..._a: unknown[]) => undefined),
}));

function banco() {
  const from = (tabela: string) => {
    const linhas = (st.tabelas[tabela] ??= []);
    const testes: Array<(l: Linha) => boolean> = [];
    let patch: Linha | null = null;
    const executar = () => {
      const achadas = linhas.filter((l) => testes.every((f) => f(l)));
      if (patch) for (const l of achadas) Object.assign(l, patch, tabela === "messages" ? { updated_at: iso(st.relogio) } : {});
      return achadas.map((l) => ({ ...l }));
    };
    const q: Record<string, unknown> = {
      select: () => q,
      update: (p: Linha) => ((patch = p), q),
      insert: async (l: Linha) => (linhas.push({ ...l }), { error: null }),
      eq: (c: string, v: unknown) => {
        const [coluna, chave] = c.split("->>");
        if (chave) testes.push((l) => (l[coluna!] as Linha | null)?.[chave] === v);
        else if (!c.includes(".")) testes.push((l) => l[c] === v);
        return q;
      },
      neq: (c: string, v: unknown) => (testes.push((l) => l[c] !== v), q),
      gte: (c: string, v: string) => (testes.push((l) => String(l[c]) >= v), q),
      is: (c: string, v: unknown) => (testes.push((l) => (l[c] ?? null) === v), q),
      in: (c: string, vs: unknown[]) => (testes.push((l) => vs.includes(l[c])), q),
      lte: (c: string, v: string) => (testes.push((l) => String(l[c]) <= v), q),
      or: (expr: string) => {
        testes.push((l) =>
          expr.split(",").some((parte) => {
            const [c, op, ...resto] = parte.split(".");
            const v = l[c!] ?? null;
            const alvo = resto.join(".");
            return op === "is" ? v === null : v !== null && (op === "lt" ? String(v) < alvo : String(v) <= alvo);
          }),
        );
        return q;
      },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: executar()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: executar(), error: null }).then(ok),
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}
const iso = (ms: number) => new Date(ms).toISOString();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => banco() }));
vi.mock("@/lib/notifications/web_push", () => ({ enviarPushAoUsuario: st.push }));
vi.mock("@/lib/auth/cron-auth", () => ({ autorizaCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/lib/agendamento-mensagem/permissao-do-autor", () => ({ autorPodeResponder: async () => st.podeResponder }));
vi.mock("@/lib/agendamento-mensagem/sessao-do-contato", () => ({
  resolverConversaConectada: async () => ({ conversation_id: "conv", channel_session_id: "canal", is_group: false }),
}));
vi.mock("@/lib/agendamento-mensagem/envio", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  autorAindaTemAcesso: async () => true,
  encaminharAgendamento: async () => st.envio,
}));

import { NextRequest } from "next/server";

import { GET } from "@/app/api/v1/cron/mensagens-agendadas/route";
import { agendadaNovaTentativaHandler, tratarFalhaDaAgendada } from "@/lib/agendamento-mensagem/nova-tentativa.handler";
import type { sendMessageHandler } from "@/app/api/v1/messages/_handler";

const INICIO = Date.parse("2026-12-31T17:30:00.000Z");
const MIN = 60_000;
const mensagem = () => st.tabelas.messages![0]!;
const agendamento = () => st.tabelas.mensagens_agendadas![0]!;
const avisos = () => st.tabelas.agent_inbox_items ?? [];
/** Cada resultado é o status que o canal devolve na próxima tentativa. */
function canal(...resultados: string[]) {
  return vi.fn(async () => {
    const status = resultados.shift() ?? "failed";
    Object.assign(mensagem(), { status, updated_at: iso(st.relogio), ...(status === "failed" ? { error_code: "waha_error", error_message: "waha_500" } : {}) });
    return { id: "msg", status };
  }) as unknown as typeof sendMessageHandler & ReturnType<typeof vi.fn>;
}
const tratar = (enviar: typeof sendMessageHandler) =>
  tratarFalhaDaAgendada("org", "msg", { admin: banco(), agora: () => st.relogio, enviar });

beforeEach(() => {
  st.relogio = INICIO;
  st.podeResponder = true;
  st.push.mockClear();
  st.tabelas = {
    messages: [
      {
        id: "msg", organization_id: "org", conversation_id: "conv", contact_id: "contato", direction: "outbound", status: "failed",
        type: "text", body: "Lembrete", media_storage_path: null, media_mime: null, media_size_bytes: null, reply_to_message_id: null,
        sent_via: "automation", sent_by_user_id: null, external_id: null, error_code: "waha_error", error_message: "waha_500",
        metadata: { source: "scheduled_message", scheduled_message_id: "ag", idempotency_key: "scheduled:ag", scheduled_by_user_id: "autor" },
        created_at: iso(INICIO), updated_at: iso(INICIO),
      },
    ],
    conversations: [{ id: "conv", organization_id: "org", channel_session_id: "canal", contacts: { is_anonymized: false }, channel_sessions: { status: "WORKING" } }],
    mensagens_agendadas: [
      {
        id: "ag", organization_id: "org", conversation_id: "conv", contact_id: "contato", channel_session_id: "canal", created_by_user_id: "autor",
        body: "Lembrete", scheduled_at: iso(INICIO), tz: "America/Sao_Paulo", status: "falhou", motivo: "envio_recusado", recorrencia: "nenhuma",
        organizations: { status: "active" }, se_desconectado: "esperar", message_id: "msg", claimed_until: null, tentativas: 0, nova_tentativa_em: null,
      },
    ],
    user_organizations: [{ organization_id: "org", user_id: "autor", revoked_at: null }],
    organizations: [{ id: "org", locale: "pt-BR", status: "active" }],
  };
});

describe("a mensagem falhou no canal", () => {
  it("antes dos 3 minutos não envia: marca a hora da nova tentativa", async () => {
    const enviar = canal("sent");
    st.relogio += MIN;
    expect(await tratar(enviar)).toMatchObject({ status: "retry", retry_at: iso(INICIO + 3 * MIN) });
    expect(enviar).not.toHaveBeenCalled();
    expect(agendamento().nova_tentativa_em).toBe(iso(INICIO + 3 * MIN));
    expect(avisos()).toEqual([]);
  });

  it("aos 3 minutos reenvia a mesma mensagem; saiu, ninguém é avisado", async () => {
    const enviar = canal("sent");
    st.relogio += 3 * MIN;
    expect(await tratar(enviar)).toMatchObject({ status: "ok", detail: "nova_tentativa_sent" });
    expect(enviar.mock.calls[0]![1]).toMatchObject({ internalMessageId: "msg", organization_id: "org" });
    expect(mensagem()).toMatchObject({ status: "sent", metadata: { agendada_tentativas: 1 } });
    expect(agendamento()).toMatchObject({ status: "encaminhada", motivo: null, nova_tentativa_em: null });
    expect(avisos()).toEqual([]);
  });

  it("⭐ 2 novas tentativas sem sucesso: para, e avisa quem agendou uma vez só", async () => {
    const enviar = canal("failed", "failed", "sent");
    st.relogio += 3 * MIN;
    expect(await tratar(enviar)).toMatchObject({ status: "retry", retry_at: iso(INICIO + 6 * MIN) });
    st.relogio += 3 * MIN;
    expect(await tratar(enviar)).toMatchObject({ detail: "avisado_esgotou" });
    st.relogio += 30 * MIN;
    expect(await tratar(enviar)).toMatchObject({ detail: "ja_avisada" });
    expect(enviar).toHaveBeenCalledTimes(2);
    expect(avisos()).toHaveLength(1);
    expect(avisos()[0]).toMatchObject({ para_user_id: "autor", ref_kind: "conversation", ref_id: "conv", title: "Mensagem agendada não entregue" });
    expect(avisos()[0]!.body).toContain("31/12 às 14:30");
    expect(st.push).toHaveBeenCalledOnce();
    expect(st.push.mock.calls[0]!.slice(0, 2)).toEqual(["org", "autor"]);
    expect(agendamento()).toMatchObject({ status: "falhou", nova_tentativa_em: null });
  });

  it("⭐ sem confirmação do canal: não manda de novo, avisa para conferir", async () => {
    Object.assign(mensagem(), { error_code: "send_timeout", error_message: "" });
    const enviar = canal("sent");
    st.relogio += 3 * MIN;
    expect(await tratar(enviar)).toMatchObject({ detail: "avisado_pode_ter_chegado" });
    expect(enviar).not.toHaveBeenCalled();
    expect(avisos()[0]!.body).toContain("pode ter chegado");
    expect(agendamento().motivo).toBe("pode_ter_chegado");
  });

  it.each([
    ["a entrega foi confirmada na espera", { status: "delivered" }],
    ["alguém já reenviou à mão", { status: "sent" }],
    ["a mensagem não é agendada", { metadata: {} }],
  ])("não faz nada: %s", async (_n, muda) => {
    Object.assign(mensagem(), muda);
    const enviar = canal("sent");
    st.relogio += 3 * MIN;
    expect((await tratar(enviar)).status).toBe("skipped");
    expect(enviar).not.toHaveBeenCalled();
    expect(avisos()).toEqual([]);
  });

  it("⭐ o canal disse que falhou, mas a mensagem apareceu na conversa: não manda de novo", async () => {
    st.tabelas.messages!.push({
      id: "eco", organization_id: "org", conversation_id: "conv", sent_via: "external_device", type: "text", body: "Lembrete",
      status: "sent", created_at: iso(INICIO + 2000), metadata: {},
    });
    const enviar = canal("sent");
    st.relogio += 3 * MIN;
    expect(await tratar(enviar)).toMatchObject({ detail: "avisado_pode_ter_chegado" });
    expect(enviar).not.toHaveBeenCalled();
  });

  it("⭐ cancelou durante a espera: não sai e ninguém é avisado", async () => {
    Object.assign(agendamento(), { status: "cancelada", motivo: "cancelada_pelo_atendente" });
    const enviar = canal("sent");
    st.relogio += 3 * MIN;
    expect(await tratar(enviar)).toMatchObject({ status: "skipped", detail: "agendamento_cancelado" });
    expect(enviar).not.toHaveBeenCalled();
    expect(avisos()).toEqual([]);
  });

  it("conexão fora do ar: espera sem gastar tentativa, e avisa depois de 1 hora", async () => {
    st.tabelas.conversations![0]!.channel_sessions = { status: "SCAN_QR_CODE" };
    const enviar = canal("sent");
    st.relogio += 3 * MIN;
    expect(await tratar(enviar)).toMatchObject({ status: "retry", detail: "conexao_fora_do_ar" });
    st.relogio += 57 * MIN;
    expect(await tratar(enviar)).toMatchObject({ detail: "avisado_numero_desconectado" });
    expect(enviar).not.toHaveBeenCalled();
    expect(mensagem().metadata).not.toHaveProperty("agendada_tentativas");
  });

  it("⭐ caiu no meio da nova tentativa: não repete, vira falha sem confirmação", async () => {
    Object.assign(mensagem(), { status: "queued", error_code: null, metadata: { ...(mensagem().metadata as Linha), agendada_tentativas: 1 } });
    const enviar = canal("sent");
    st.relogio += MIN;
    expect(await tratar(enviar)).toMatchObject({ status: "retry", detail: "tentativa_em_voo" });
    st.relogio += 4 * MIN;
    expect(await tratar(enviar)).toMatchObject({ detail: "avisado_pode_ter_chegado" });
    expect(enviar).not.toHaveBeenCalled();
  });

  it("⭐ dois anexos falharam: um aviso só, e o que saiu depois não esconde o que falta", async () => {
    const outro = { ...mensagem(), id: "msg2", metadata: { ...(mensagem().metadata as Linha) } };
    st.tabelas.messages!.push(outro);
    Object.assign(mensagem(), { error_code: "131026" });
    await tratar(canal());
    Object.assign(outro, { error_code: "131026" });
    const tratarOutro = (enviar: typeof sendMessageHandler) =>
      tratarFalhaDaAgendada("org", "msg2", { admin: banco(), agora: () => st.relogio, enviar });
    await tratarOutro(canal());
    expect(avisos()).toHaveLength(1);

    Object.assign(outro, { error_code: "canal_error", error_message: "canal_500", metadata: { ...(outro.metadata as Linha), agendada_avisada_em: undefined } });
    const enviar = vi.fn(async () => (Object.assign(outro, { status: "sent" }), { id: "msg2", status: "sent" })) as unknown as typeof sendMessageHandler;
    st.relogio += 3 * MIN;
    expect(await tratarOutro(enviar)).toMatchObject({ detail: "nova_tentativa_sent" });
    expect(agendamento()).toMatchObject({ status: "falhou", message_id: "msg" });
  });

  it("quem agendou perdeu a permissão: não envia e avisa", async () => {
    st.podeResponder = false;
    const enviar = canal("sent");
    st.relogio += 3 * MIN;
    expect(await tratar(enviar)).toMatchObject({ detail: "avisado_sem_acesso" });
    expect(enviar).not.toHaveBeenCalled();
  });

  it("quem agendou saiu da equipe: o aviso é da empresa inteira", async () => {
    st.tabelas.user_organizations = [];
    Object.assign(mensagem(), { error_code: "131026" });
    await tratar(canal());
    expect(avisos()[0]).toMatchObject({ para_user_id: null });
    expect(st.push).not.toHaveBeenCalled();
  });

  it("falha de mensagem escrita por pessoa sai sem ir ao banco", async () => {
    const r = await agendadaNovaTentativaHandler.handle({ organization_id: "org", entity_id: "msg", payload: { message_id: "msg", sent_via: "manual" } } as never);
    expect(r.status).toBe("skipped");
  });
});

describe("falhou antes de virar mensagem", () => {
  const rodar = async () => (await (await GET(new NextRequest("http://x/"))).json()).data;

  it("⭐ espera 3 minutos, tenta 2 vezes com a mesma data, e então avisa", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: INICIO });
    try {
      Object.assign(agendamento(), { status: "agendada", motivo: null, message_id: null });
      expect(await rodar()).toMatchObject({ tentando: 1, falhas: 0 });
      expect(agendamento()).toMatchObject({ status: "agendada", tentativas: 1, scheduled_at: iso(INICIO), nova_tentativa_em: iso(INICIO + 3 * MIN) });
      vi.setSystemTime(INICIO + MIN);
      expect(await rodar()).toMatchObject({ processadas: 0 });
      vi.setSystemTime(INICIO + 3 * MIN);
      expect(await rodar()).toMatchObject({ tentando: 1 });
      expect(avisos()).toEqual([]);
      vi.setSystemTime(INICIO + 6 * MIN);
      expect(await rodar()).toMatchObject({ tentando: 0, falhas: 1 });
      expect(agendamento()).toMatchObject({ status: "falhou", motivo: "midia_indisponivel", nova_tentativa_em: null });
      expect(avisos()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
