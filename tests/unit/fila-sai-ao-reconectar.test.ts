import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * O QUE A PESSOA ESCREVEU COM A CONEXÃO CAÍDA SAI QUANDO ELA VOLTA — E O
 * PEDIDO QUE NÃO CHEGOU AO WAHA VOLTA PARA A FILA EM VEZ DE VIRAR FALHA.
 *
 * ─── Os dois defeitos (avaliação de 28/11/2026, WAHA de mentira) ────────────
 *
 * 1. Três mensagens da pessoa com a conexão STOPPED ficaram `queued` e, com a
 *    conexão de volta a WORKING, não saíram em seis minutos — nem sairiam: só
 *    IA, automação e sistema tinham resgate (`redriveQueued`).
 * 2. Com o contêiner do WAHA parado e a conexão ainda WORKING no banco, a
 *    mensagem virava `failed waha_error` na hora, embora o pedido nem tivesse
 *    saído da máquina.
 *
 * O conserto está em `lib/messaging/fila-ao-reconectar.ts` e
 * `lib/channels/envio-nao-chegou.ts`.
 */

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            is: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
            maybeSingle: async () => ({ data: null, error: null }),
          }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
        maybeSingle: async () => ({ data: null, error: null }),
      }),
      maybeSingle: async () => ({ data: null, error: null }),
    }),
    rpc: async () => ({ data: null, error: null }),
  }),
}));

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { MOTIVO_CANAL_INALCANCAVEL } from "@/lib/channels/envio-nao-chegou";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { getRegisteredHandlers } from "@/lib/event-log/dispatcher";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import {
  conexaoVoltou,
  esperaAConexao,
  EVENTO_STATUS_DA_CONEXAO,
  MOTIVO_CONEXAO_FORA,
} from "@/lib/messaging/fila-ao-reconectar";
import { filaAoReconectarHandler, tratarFilaAoReconectar } from "@/lib/messaging/fila-ao-reconectar.handler";
import { EVENTO_REENVIO_DESACELERADO } from "@/lib/messaging/reenvio-desacelerado";
import { mensagemDaDesistencia } from "@/lib/messaging/reenvio-desacelerado.handler";
import type { SendMessageInput } from "@/lib/schemas";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function conversaPeloWaha() {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    bot_silenced_until: null,
    provider_conversation_id: null,
    last_inbound_at: new Date(Date.now() - 3_600_000).toISOString(),
    contacts: { phone_number: "+5511900000001", wa_identity: null, wa_lid: null, is_blocked: false },
    channel_sessions: {
      id: SESSION,
      organization_id: ORG,
      provider: "waha",
      waha_session_name: "default",
      status: "WORKING",
      archived_at: null,
    },
  };
}

/** O `fetch` do Node quando o WAHA não aceita conexão: TypeError com a causa real. */
function wahaRecusaConexao() {
  return vi.fn(async () => {
    throw Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("connect ECONNREFUSED 172.18.0.5:3000"), { code: "ECONNREFUSED" }),
    });
  });
}

/** O `fetch` quando a conexão cai no meio: o pedido pode ter chegado. */
function wahaCortaNoMeio() {
  return vi.fn(async () => {
    throw Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }),
    });
  });
}

const doUsuario: HandlerCtx = { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-1" };

describe("o envio: o pedido que não chegou ao WAHA volta para a fila", () => {
  it("⭐ conexão recusada: a linha fica `queued` com o motivo, e sai o pedido de nova tentativa", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", "http://waha.teste");
    vi.stubEnv("WAHA_API_KEY", "chave-de-teste");
    vi.stubGlobal("fetch", wahaRecusaConexao());
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversaPeloWaha() });

    const msg = await sendMessageHandler(supabase, doUsuario, { conversation_id: CONV, type: "text", body: "oi" } as SendMessageInput);

    expect((msg as { status: string }).status).toBe("queued");
    expect((msg as { metadata?: Record<string, unknown> }).metadata).toMatchObject({ queued_reason: MOTIVO_CANAL_INALCANCAVEL });
    const pedidos = capturas.rpcs.filter((r) => r.nome === "emit_event" && r.args.p_event_type === EVENTO_REENVIO_DESACELERADO);
    expect(pedidos, "uma recusa, um pedido").toHaveLength(1);
    expect(pedidos[0]!.args).toMatchObject({ p_payload: { queued_reason: MOTIVO_CANAL_INALCANCAVEL, espera_ms: 30_000 } });
    // Não é falha: nada de `message.failed`.
    expect(capturas.rpcs.some((r) => r.args.p_event_type === "message.failed")).toBe(false);
  });

  it("⭐ conexão cortada no meio: segue `failed` (o pedido pode ter chegado — envio em dobro é pior)", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", "http://waha.teste");
    vi.stubEnv("WAHA_API_KEY", "chave-de-teste");
    vi.stubGlobal("fetch", wahaCortaNoMeio());
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversaPeloWaha() });

    const msg = await sendMessageHandler(supabase, doUsuario, { conversation_id: CONV, type: "text", body: "oi" } as SendMessageInput);

    expect((msg as { status: string }).status).toBe("failed");
    expect(capturas.rpcs.some((r) => r.args.p_event_type === EVENTO_REENVIO_DESACELERADO)).toBe(false);
  });

  it("campanha (laço próprio) com o WAHA recusando: segue `failed`, nenhum pedido sai", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", "http://waha.teste");
    vi.stubEnv("WAHA_API_KEY", "chave-de-teste");
    vi.stubGlobal("fetch", wahaRecusaConexao());
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversaPeloWaha() });
    const ctx: HandlerCtx = { organization_id: ORG, actor: { type: "webhook_source", id: "campaign:c-1" }, requestId: "req-2" };

    const msg = await sendMessageHandler(supabase, ctx, { conversation_id: CONV, type: "text", body: "oi" } as SendMessageInput);

    expect((msg as { status: string }).status).toBe("failed");
    expect(capturas.rpcs.some((r) => r.args.p_event_type === EVENTO_REENVIO_DESACELERADO)).toBe(false);
  });
});

describe("as regras puras", () => {
  it("só a VOLTA para WORKING conta", () => {
    expect(conexaoVoltou({ from_status: "STOPPED", to_status: "WORKING" })).toBe(true);
    expect(conexaoVoltou({ from_status: "SCAN_QR_CODE", to_status: "WORKING" })).toBe(true);
    expect(conexaoVoltou({ from_status: "WORKING", to_status: "STOPPED" })).toBe(false);
    expect(conexaoVoltou({ from_status: "STOPPED", to_status: "FAILED" })).toBe(false);
    expect(conexaoVoltou({ from_status: "WORKING", to_status: "WORKING" })).toBe(false);
    expect(conexaoVoltou(null)).toBe(false);
  });

  it("só a mensagem da PESSOA que esperava a conexão é dele", () => {
    expect(esperaAConexao({ sent_via: "user", metadata: { queued_reason: MOTIVO_CONEXAO_FORA } })).toBe(true);
    expect(esperaAConexao({ sent_via: "user", metadata: { queued_reason: MOTIVO_CANAL_INALCANCAVEL } })).toBe(true);
    // IA, automação e sistema têm o resgate do watchdog: dois donos seriam dois envios.
    expect(esperaAConexao({ sent_via: "ai", metadata: { queued_reason: MOTIVO_CONEXAO_FORA } })).toBe(false);
    expect(esperaAConexao({ sent_via: "automation", metadata: { queued_reason: MOTIVO_CONEXAO_FORA } })).toBe(false);
    // Outro motivo (canal sem credencial, desacelerar) tem outro dono.
    expect(esperaAConexao({ sent_via: "user", metadata: { queued_reason: "waha_not_configured" } })).toBe(false);
    expect(esperaAConexao({ sent_via: "user", metadata: null })).toBe(false);
  });

  it("a desistência diz o motivo de verdade", () => {
    expect(mensagemDaDesistencia(MOTIVO_CANAL_INALCANCAVEL)).toMatch(/fora do ar/);
    expect(mensagemDaDesistencia(MOTIVO_CONEXAO_FORA)).toMatch(/conexão do WhatsApp voltou/);
    expect(mensagemDaDesistencia("zernio_throttled")).toMatch(/limitou o ritmo/);
  });
});

/** Banco falso: devolve as linhas pedidas e guarda os filtros da consulta. */
function bancoFalso(linhas: unknown[], erro: { message: string } | null = null) {
  const filtros: Record<string, unknown> = {};
  const consulta = {
    select: () => consulta,
    eq: (coluna: string, valor: unknown) => {
      filtros[coluna] = valor;
      return consulta;
    },
    gt: (coluna: string, valor: unknown) => {
      filtros[`${coluna}>`] = valor;
      return consulta;
    },
    order: () => consulta,
    limit: async () => ({ data: erro ? null : linhas, error: erro }),
  };
  return { admin: { from: () => consulta }, filtros };
}

const AGORA = Date.parse("2026-11-28T15:00:00Z");
function evento(payload: Record<string, unknown>): EventRow {
  return {
    id: "ev-1",
    organization_id: ORG,
    event_type: EVENTO_STATUS_DA_CONEXAO,
    entity_kind: "channel_session",
    entity_id: SESSION,
    payload,
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

describe("o consumidor: a conexão voltou, a fila da pessoa sai", () => {
  it("⭐ pede o reenvio de cada mensagem da pessoa que esperava, na ordem, e só delas", async () => {
    const banco = bancoFalso([
      { id: "m1", sent_via: "user", metadata: { queued_reason: MOTIVO_CONEXAO_FORA } },
      { id: "m2", sent_via: "user", metadata: { queued_reason: MOTIVO_CANAL_INALCANCAVEL } },
      { id: "m3", sent_via: "user", metadata: { queued_reason: "waha_not_configured" } },
    ]);
    const pedir = vi.fn(async () => {});

    const r = await tratarFilaAoReconectar(evento({ channel_session_id: SESSION, from_status: "STOPPED", to_status: "WORKING" }), {
      admin: banco.admin as never,
      conferirNumero: async () => "sem_referencia",
      agora: () => AGORA,
      pedir,
    });

    expect(r).toMatchObject({ status: "ok", detail: "pedidos_2" });
    expect(pedir.mock.calls.map((c) => (c as unknown as [unknown, { messageId: string; queuedReason: string }])[1])).toEqual([
      expect.objectContaining({ organizationId: ORG, messageId: "m1", queuedReason: MOTIVO_CONEXAO_FORA }),
      expect.objectContaining({ organizationId: ORG, messageId: "m2", queuedReason: MOTIVO_CANAL_INALCANCAVEL }),
    ]);
    // A consulta é da organização do evento, da conexão que voltou, só da pessoa e só do que está na fila.
    expect(banco.filtros).toMatchObject({
      organization_id: ORG,
      channel_session_id: SESSION,
      direction: "outbound",
      status: "queued",
      sent_via: "user",
      "created_at>": new Date(AGORA - 24 * 60 * 60 * 1000).toISOString(),
    });
  });

  it("conexão que CAIU (ou trocou de um parado para outro) não pede nada", async () => {
    const banco = bancoFalso([{ id: "m1", sent_via: "user", metadata: { queued_reason: MOTIVO_CONEXAO_FORA } }]);
    const pedir = vi.fn(async () => {});
    const r = await tratarFilaAoReconectar(evento({ channel_session_id: SESSION, from_status: "WORKING", to_status: "STOPPED" }), {
      admin: banco.admin as never,
      conferirNumero: async () => "sem_referencia",
      pedir,
    });
    expect(r).toMatchObject({ status: "skipped", detail: "nao_e_volta_da_conexao" });
    expect(pedir).not.toHaveBeenCalled();
  });

  it("leitura da fila que falha tenta de novo depois", async () => {
    const banco = bancoFalso([], { message: "rede" });
    const r = await tratarFilaAoReconectar(evento({ channel_session_id: SESSION, from_status: "STOPPED", to_status: "WORKING" }), {
      admin: banco.admin as never,
      conferirNumero: async () => "sem_referencia",
      agora: () => AGORA,
      pedir: vi.fn(),
    });
    expect(r).toMatchObject({ status: "retry", retry_at: new Date(AGORA + 30_000).toISOString() });
  });

  it("conexão ligada a OUTRO número não reenvia nada (docs/specs/permissoes-por-cargo.md)", async () => {
    const lidas: string[] = [];
    const admin = {
      from: (tabela: string) => {
        lidas.push(tabela);
        const q: Record<string, unknown> = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: null, error: null }) };
        return q;
      },
    };
    const pedir = vi.fn(async () => {});
    const r = await tratarFilaAoReconectar(evento({ channel_session_id: SESSION, from_status: "SCAN_QR_CODE", to_status: "WORKING" }), {
      admin: admin as never,
      agora: () => AGORA,
      pedir,
      conferirNumero: async () => "diferente",
    });
    expect(r).toMatchObject({ status: "skipped", detail: "outro_numero" });
    expect(pedir).not.toHaveBeenCalled();
    expect(lidas).not.toContain("messages");
  });

  it("está registrado para o evento da conexão e pula organização parada", () => {
    ensureHandlersRegistered();
    const registrado = getRegisteredHandlers().find((h) => h.key === filaAoReconectarHandler.key);
    expect(registrado?.events).toEqual([EVENTO_STATUS_DA_CONEXAO]);
    expect(registrado?.naOrgParada).toBe("pula");
  });
});
