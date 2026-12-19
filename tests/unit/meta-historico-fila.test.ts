import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A fila do histórico da coexistência: guardar antes de responder, gravar sem
 * nenhum efeito de mensagem nova e nunca perder uma parte (o pedido à Meta é único).
 */

const h = vi.hoisted(() => ({
  apagados: new Set<string>(),
  erroDoLote: undefined as string | undefined,
  anonimizado: false,
  interno: false,
  estados: [] as Array<{ progresso?: number | null; somarMensagens?: number; campos?: Record<string, unknown> }>,
}));

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/i18n/idioma-do-aviso", () => ({ idiomaDoAviso: async () => "pt-BR" }));
vi.mock("@/lib/escalacao/numero-interno-de-aviso", () => ({ ehNumeroInternoDeAviso: async () => h.interno }));
vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefoneComAnonimizacao: async () =>
    h.anonimizado ? { id: "c", phone_number: null, is_anonymized: true } : null,
}));
vi.mock("@/lib/channels/meta/titular-apagado", () => ({
  perguntarTitularesApagadosNoLote: async () => ({ apagados: h.apagados, erro: h.erroDoLote }),
}));
vi.mock("@/lib/channels/meta/sincronizacao-estado", () => ({
  gravarEstadoDaSincronizacao: async (_alvo: unknown, m: (typeof h.estados)[number]) => {
    h.estados.push(m);
    return true;
  },
}));

import {
  esvaziarFilaDoHistorico,
  guardarParteDoHistorico,
  PRAZO_ANTES_DE_DESISTIR_MS,
  TENTATIVAS_MAXIMAS,
} from "@/lib/channels/meta/historico-fila";

type Linha = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Banco em memória que aplica filtro, ordem e os dois índices únicos que importam. */
function banco() {
  const t: Record<string, Linha[]> = {
    webhook_events_log: [],
    messages: [],
    agent_inbox_items: [],
    organizations: [{ id: "o1", status: "active" }],
    channel_sessions: [{ id: "s1", organization_id: "o1", archived_at: null, metadata: {} }],
  };
  const rpcs: Array<{ nome: string; args: Linha }> = [];
  const falhas = { insertMensagens: null as string | null, contato: null as string | null, log: null as Linha | null };
  let seq = 0;
  const from = (tabela: string) => {
    const filtros: Array<(l: Linha) => boolean> = [];
    const ordens: string[] = [];
    let limite = Infinity;
    let op: { tipo: "select" | "insert" | "update"; dado?: any } = { tipo: "select" }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const executar = (): { data: Linha[] | null; error: Linha | null } => {
      const linhas = (t[tabela] ??= []);
      if (op.tipo === "insert") {
        const novas: Linha[] = (Array.isArray(op.dado) ? op.dado : [op.dado]).map((l: Linha) => ({ id: `id${++seq}`, ...l }));
        if (tabela === "messages" && falhas.insertMensagens) return { data: null, error: { code: "XX", message: falhas.insertMensagens } };
        if (tabela === "webhook_events_log" && falhas.log) return { data: null, error: falhas.log };
        const chave = tabela === "messages" ? "external_id" : "id";
        if (novas.some((n) => linhas.some((l) => l[chave] === n[chave]))) return { data: null, error: { code: "23505", message: "dup" } };
        linhas.push(...novas);
        return { data: novas, error: null };
      }
      let achadas = linhas.filter((l) => filtros.every((f) => f(l)));
      if (op.tipo === "update") {
        achadas.forEach((l) => Object.assign(l, op.dado));
        return { data: achadas, error: null };
      }
      achadas = [...achadas].sort((a, b) => {
        for (const o of ordens) if (a[o] !== b[o]) return a[o] < b[o] ? -1 : 1;
        return 0;
      });
      return { data: structuredClone(achadas.slice(0, limite)), error: null };
    };
    const c: Linha = {
      // O arquivo não tem FK para a organização: um embed aqui seria recusado pelo banco.
      select: (colunas?: string) => {
        if (colunas?.includes("(")) throw new Error(`embed inesperado em ${tabela}: ${colunas}`);
        return c;
      },
      insert: (d: unknown) => ((op = { tipo: "insert", dado: d }), c),
      update: (d: unknown) => ((op = { tipo: "update", dado: d }), c),
      eq: (k: string, v: unknown) => (filtros.push((l) => l[k] === v), c),
      neq: (k: string, v: unknown) => (filtros.push((l) => l[k] !== v), c),
      in: (k: string, v: unknown[]) => (filtros.push((l) => v.includes(l[k])), c),
      not: (k: string, _o: string, v: string) => (filtros.push((l) => !v.slice(1, -1).split(",").includes(l[k])), c),
      order: (k: string) => (ordens.push(k), c),
      limit: (n: number) => ((limite = n), c),
      maybeSingle: async () => {
        const r = executar();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      then: (ok: (v: unknown) => unknown, nok?: (e: unknown) => unknown) => Promise.resolve(executar()).then(ok, nok),
    };
    return c;
  };
  const admin = {
    from,
    rpc: async (nome: string, args: Linha) => {
      rpcs.push({ nome, args });
      if (nome === "fn_upsert_wa_contact") {
        if (falhas.contato === args.p_chat_id) return { data: null, error: { message: "banco fora" } };
        return { data: `contato:${args.p_phone}`, error: null };
      }
      if (nome === "fn_upsert_wa_conversation_importada") return { data: `conversa:${args.p_contact}`, error: null };
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;
  return { admin, t, rpcs, falhas };
}

const SESSAO = { id: "s1", organizationId: "o1", wabaId: "w1" };
const msg = (id: string, extra: Linha = {}) => ({
  from: "5511988887777",
  id,
  timestamp: "1760000000",
  type: "text",
  text: { body: `texto ${id}` },
  history_context: { status: "READ" },
  ...extra,
});
const parte = (threads: Linha[], progress = 40) => ({
  metadata: { display_phone_number: "5511300000000", phone_number_id: "p1" },
  history: [{ metadata: { phase: 0, chunk_order: 1, progress }, threads }],
});
const evento = (valor: Linha, midia = false) => ({ kind: "history" as const, wabaId: "w1", phoneNumberId: "p1", midia, valor });
const semPressa = { prazo: Number.POSITIVE_INFINITY };

async function comParte(valor: Linha, midia = false) {
  const b = banco();
  await guardarParteDoHistorico(b.admin, SESSAO, evento(valor, midia));
  b.t.webhook_events_log!.forEach((l) => (l.received_at = new Date().toISOString()));
  return b;
}

beforeEach(() => {
  h.apagados = new Set();
  h.erroDoLote = undefined;
  h.anonimizado = false;
  h.interno = false;
  h.estados = [];
});

describe("guardar", () => {
  it("guarda a parte e trata o reenvio da Meta como já guardada", async () => {
    const b = banco();
    const v = parte([{ id: "5511988887777", messages: [msg("a")] }]);
    expect(await guardarParteDoHistorico(b.admin, SESSAO, evento(v))).toBe(true);
    expect(await guardarParteDoHistorico(b.admin, SESSAO, evento(v))).toBe(true);
    expect(b.t.webhook_events_log).toHaveLength(1);
    expect(b.t.webhook_events_log![0]).toMatchObject({ status: "received", event_type: "meta_historico", provider: "meta_cloud" });
  });

  it("parte idêntica de uma já encerrada volta à fila (outra conexão do mesmo número)", async () => {
    const b = banco();
    const v = parte([{ id: "5511988887777", messages: [msg("a")] }]);
    await guardarParteDoHistorico(b.admin, SESSAO, evento(v));
    Object.assign(b.t.webhook_events_log![0]!, { status: "dead", payload_parsed: null, attempts: 10, archived_at: "x" });
    expect(await guardarParteDoHistorico(b.admin, SESSAO, evento(v))).toBe(true);
    expect(b.t.webhook_events_log).toMatchObject([
      { status: "received", attempts: 0, archived_at: null, payload_parsed: { valor: v } },
    ]);
  });

  it("diz que não guardou quando o banco recusa", async () => {
    const b = banco();
    b.falhas.log = { code: "57014", message: "timeout" };
    expect(await guardarParteDoHistorico(b.admin, SESSAO, evento(parte([])))).toBe(false);
  });
});

describe("esvaziar", () => {
  it("grava contato, conversa e mensagens marcadas como histórico, e apaga o conteúdo da fila", async () => {
    const b = await comParte(
      parte([{ id: "5511988887777", messages: [msg("a"), msg("b", { from: "5511300000000", timestamp: "1760000100" })] }]),
    );
    const r = await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(r).toEqual({ partes: 1, mensagens: 2, adiadas: 0, mortas: 0 });
    expect(b.t.messages).toMatchObject([
      { external_id: "a", direction: "inbound", status: "delivered", metadata: { historico_importado: "true" } },
      { external_id: "b", direction: "outbound", status: "read", sent_via: "external_device" },
    ]);
    const nomes = b.rpcs.map((x) => x.nome);
    expect(nomes).toEqual(["fn_upsert_wa_contact", "fn_upsert_wa_conversation_importada"]);
    expect(b.rpcs[1]!.args.p_last_message_at).toBe("2025-10-09T08:55:00.000Z");
    expect(b.t.webhook_events_log![0]).toMatchObject({ status: "processed", payload_parsed: null });
    expect(h.estados.at(-1)).toMatchObject({ progresso: 40, somarMensagens: 2 });
    expect(h.estados.at(-1)!.campos).not.toHaveProperty("historico_concluido_em");
  });

  it("não grava de novo a mensagem que já existe", async () => {
    const b = await comParte(parte([{ id: "5511988887777", messages: [msg("a"), msg("b")] }]));
    b.t.messages!.push({ id: "x", organization_id: "o1", external_id: "a" });
    expect((await esvaziarFilaDoHistorico(b.admin, semPressa)).mensagens).toBe(1);
    expect(b.t.messages).toHaveLength(2);
  });

  it("com 100% e fila vazia, marca como concluído", async () => {
    const b = await comParte(parte([{ id: "5511988887777", messages: [msg("a")] }], 100));
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(h.estados.at(-1)!.campos).toHaveProperty("historico_concluido_em");
  });

  it("titular apagado a pedido não volta, e quem não foi apagado entra", async () => {
    h.apagados = new Set(["+5511988887777"]);
    const b = await comParte(
      parte([
        { id: "5511988887777", messages: [msg("a")] },
        { id: "5511977776666", messages: [msg("b", { from: "5511977776666" })] },
      ]),
    );
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.messages!.map((m) => m.external_id)).toEqual(["b"]);
    expect(b.t.webhook_events_log![0]!.status).toBe("processed");
  });

  it("sem resposta sobre os apagados, nada entra e a parte espera", async () => {
    h.erroDoLote = "rede";
    const b = await comParte(parte([{ id: "5511988887777", messages: [msg("a")] }]));
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.messages).toEqual([]);
    expect(b.t.webhook_events_log![0]).toMatchObject({ status: "received", attempts: 1 });
    expect(b.t.webhook_events_log![0]!.payload_parsed.valor).toBeTruthy();
  });

  it.each(["anonimizado", "interno"] as const)("contato %s fica de fora", async (qual) => {
    h[qual] = true;
    const b = await comParte(parte([{ id: "5511988887777", messages: [msg("a")] }]));
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.messages).toEqual([]);
    expect(b.t.webhook_events_log![0]!.status).toBe("processed");
  });

  it("uma conversa que falha não segura as outras, e só ela é refeita", async () => {
    const b = await comParte(
      parte([
        { id: "5511988887777", messages: [msg("a")] },
        { id: "5511977776666", messages: [msg("b", { from: "5511977776666" })] },
      ]),
    );
    b.falhas.contato = "5511988887777";
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.messages!.map((m) => m.external_id)).toEqual(["b"]);
    expect(b.t.webhook_events_log![0]).toMatchObject({ status: "received", payload_parsed: { pendentes: [0] } });
    b.falhas.contato = null;
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.messages!.map((m) => m.external_id)).toEqual(["b", "a"]);
    expect(b.t.webhook_events_log![0]!.status).toBe("processed");
  });

  it("acabou o tempo: guarda o que falta e não conta como tentativa", async () => {
    const b = await comParte(
      parte([
        { id: "5511988887777", messages: [msg("a")] },
        { id: "5511977776666", messages: [msg("b", { from: "5511977776666" })] },
      ]),
    );
    const relogio = () => (b.t.messages!.length > 0 ? 100 : 0);
    const r = await esvaziarFilaDoHistorico(b.admin, { prazo: 50, relogio });
    expect(r).toMatchObject({ adiadas: 1, mensagens: 1 });
    expect(b.t.webhook_events_log![0]).toMatchObject({ status: "received", attempts: 0, payload_parsed: { pendentes: [1] } });
  });

  it("organização suspensa espera", async () => {
    const b = await comParte(parte([{ id: "5511988887777", messages: [msg("a")] }]));
    b.t.organizations![0]!.status = "suspended";
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.webhook_events_log![0]).toMatchObject({ status: "received", attempts: 0 });
  });

  it("banco fora por dez voltas não mata a parte", async () => {
    const b = await comParte(parte([{ id: "5511988887777", messages: [msg("a")] }]));
    b.falhas.insertMensagens = "fora";
    for (let i = 0; i < TENTATIVAS_MAXIMAS + 2; i++) await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.webhook_events_log![0]!.status).toBe("received");
    b.falhas.insertMensagens = null;
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.messages).toHaveLength(1);
  });

  it("várias partes do mesmo canal gravam o andamento uma vez só", async () => {
    const b = await comParte(parte([{ id: "5511988887777", messages: [msg("a")] }], 40));
    await guardarParteDoHistorico(b.admin, SESSAO, evento(parte([{ id: "5511988887777", messages: [msg("b")] }], 100)));
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(h.estados).toHaveLength(1);
    expect(h.estados[0]).toMatchObject({ progresso: 100, somarMensagens: 2 });
    expect(h.estados[0]!.campos).toHaveProperty("historico_concluido_em");
  });

  it("depois do limite de tentativas e do prazo desiste, guarda o conteúdo e avisa uma vez", async () => {
    const b = await comParte(parte([{ id: "5511988887777", messages: [msg("a")] }]));
    b.falhas.insertMensagens = "coluna recusou";
    b.t.webhook_events_log![0]!.received_at = new Date(Date.now() - PRAZO_ANTES_DE_DESISTIR_MS - 1000).toISOString();
    for (let i = 0; i < TENTATIVAS_MAXIMAS + 2; i++) await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.webhook_events_log![0]).toMatchObject({ status: "dead", attempts: TENTATIVAS_MAXIMAS });
    expect(b.t.webhook_events_log![0]!.payload_parsed.valor).toBeTruthy();
    expect(b.t.agent_inbox_items).toHaveLength(1);
  });

  it("recusa do dono do número vira estado", async () => {
    const b = await comParte({ metadata: { phone_number_id: "p1" }, history: [{ errors: [{ code: 2593109 }] }] });
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(h.estados.at(-1)!.campos).toHaveProperty("historico_recusado_em");
  });

  it("canal excluído descarta a parte", async () => {
    const b = await comParte(parte([{ id: "5511988887777", messages: [msg("a")] }]));
    b.t.channel_sessions![0]!.archived_at = "2026-01-01";
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.messages).toEqual([]);
    expect(b.t.webhook_events_log![0]).toMatchObject({ status: "processed", payload_parsed: null });
  });
});

describe("arquivos do histórico", () => {
  const entrega = {
    metadata: { display_phone_number: "5511300000000", phone_number_id: "p1" },
    messages: [{ from: "5511988887777", id: "a", timestamp: "1760000000", type: "image", image: { id: "m1", mime_type: "image/jpeg", caption: "foto" } }],
  };

  it("completa a mensagem e pede o arquivo", async () => {
    const b = await comParte(entrega, true);
    b.t.messages!.push({
      id: "x", organization_id: "o1", external_id: "a", conversation_id: "cv", body: null, media_url: null, type: "document",
      metadata: { historico_importado: "true", raw_type: "media_placeholder", media_status: "nao_enviada" },
    });
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.messages![0]).toMatchObject({ type: "image", body: "foto", media_url: "meta-media:m1", media_mime: "image/jpeg" });
    expect(b.t.messages![0]!.metadata).toEqual({ historico_importado: "true", meta_media_id: "m1", voice: false });
    expect(b.rpcs).toMatchObject([{ nome: "emit_event", args: { p_event_type: "media.persist_requested" } }]);
    expect(b.t.webhook_events_log![0]!.status).toBe("processed");
  });

  it("arquivo antes da mensagem espera, e desiste depois de um dia", async () => {
    const b = await comParte(entrega, true);
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.webhook_events_log![0]).toMatchObject({ status: "received", attempts: 1 });
    b.t.webhook_events_log![0]!.received_at = new Date(Date.now() - 25 * 3600_000).toISOString();
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.webhook_events_log![0]).toMatchObject({ status: "processed", payload_parsed: null });
  });

  it("não mexe em mensagem que chegou ao vivo", async () => {
    const b = await comParte(entrega, true);
    b.t.messages!.push({ id: "x", organization_id: "o1", external_id: "a", type: "image", media_url: null, metadata: {} });
    await esvaziarFilaDoHistorico(b.admin, semPressa);
    expect(b.t.messages![0]!.media_url).toBeNull();
    expect(b.rpcs).toEqual([]);
  });
});
