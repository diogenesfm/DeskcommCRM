/**
 * A resposta GENUÍNA pelo celular carimba a conversa como respondida pelo
 * celular (`fn_marcar_respondida_pelo_celular`, migration 9636), e é esse
 * carimbo que tira a conversa da Fila. O eco de um envio do próprio CRM NÃO
 * carimba: quem respondeu pelo CRM já virou dono ("quem responde primeiro
 * assume"), e a IA não é atendimento pelo celular.
 *
 * Prova pelo `dispatchWahaEvent` real (admin client mockado), o mesmo dublê de
 * `waha-ingest-atendimento-manual.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// `lib/waha/ingest.ts` alcança `lib/env.ts` (que valida na importação) via
// `pos-entrada`/`ai-response-worker`. Mesma isca dos irmãos.
const envMock: Record<string, string> = {
  ANTHROPIC_API_KEY: "sk-ant-teste",
  AI_GATEWAY_API_KEY: "",
  AI_GATEWAY_BASE_URL: "",
  OPENROUTER_API_KEY: "",
  OPENROUTER_BASE_URL: "",
  OPENAI_API_KEY: "",
};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}), isServiceRoleConfigured: () => false }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/channels/health", () => ({ sincronizarSaudeDaConexao: vi.fn(async () => {}) }));

import { dispatchWahaEvent } from "@/lib/waha/ingest";

const ORG = "org-1";
const SESSION = { id: "sess-1", organization_id: ORG, is_warmup_complete: true, warmup_started_at: null };

interface Captura {
  conversationUpdates: Array<Record<string, unknown>>;
  rpcs: string[];
}

function makeAdmin(cap: Captura, jaRegistrada: boolean) {
  const table = (name: string) => {
    let selectCols = "";
    let mode: "select" | "insert" | "update" = "select";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: (c?: string) => {
        selectCols = c ?? "";
        return chain;
      },
      insert: () => {
        mode = "insert";
        return chain;
      },
      update: (p: Record<string, unknown>) => {
        mode = "update";
        if (name === "conversations") cap.conversationUpdates.push(p);
        return chain;
      },
      eq: () => chain,
      in: () => chain,
      limit: () => chain,
      // `ehEcoDeEnvioNosso` (lib/waha/ingest.ts, issue #519) consulta com
      // `.is("external_id", null).in("status", …).gte("created_at", …)`. Sem
      // estes elos o dublê estoura com "is is not a function" e o caso cai por
      // um motivo que nada tem a ver com o que ele mede. O `then` do fim da
      // cadeia devolve `{ data: null }`, ou seja: NENHUM envio nosso em voo —
      // que é o cenário deste arquivo (a mensagem é digitação humana de
      // verdade). Quem cobre o eco é `eco-do-envio-nao-silencia-o-bot.test.ts`.
      is: () => chain,
      // A re-checagem pós-insert (corrida com o envio) filtra por `neq`. O
      // `maybeSingle` deste dublê responde pelo cenário, não pelos filtros.
      neq: () => chain,
      gte: () => chain,
      order: () => chain,
      maybeSingle: () => {
        if (name === "messages" && mode === "select") {
          // dedup por external_id: null = mensagem genuína do celular
          return Promise.resolve({ data: jaRegistrada ? { id: "eco" } : null, error: null });
        }
        if (name === "messages" && mode === "insert") {
          return Promise.resolve({ data: { id: "msg-nova" }, error: null });
        }
        if (name === "conversations" && selectCols.includes("bot_silenced_until")) {
          return Promise.resolve({ data: { bot_silenced_until: null }, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
      then: (r: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(r),
    };
    return chain;
  };
  return {
    from: (n: string) => table(n),
    rpc: (fn: string) => {
      cap.rpcs.push(fn);
      if (fn === "fn_upsert_wa_contact") return Promise.resolve({ data: "contact-1", error: null });
      if (fn === "fn_upsert_wa_conversation") return Promise.resolve({ data: "conv-1", error: null });
      return Promise.resolve({ data: null, error: null });
    },
  } as never;
}

const envelopeFromMe = {
  event: "message.any",
  payload: {
    id: "true_5511999999999@c.us_ABCD",
    fromMe: true,
    to: "5511999999999@c.us",
    body: "Oi! Já te respondo com os detalhes.",
    type: "text",
    timestamp: Math.floor(Date.now() / 1000),
  },
};

beforeEach(() => vi.clearAllMocks());

describe("resposta pelo celular tira a conversa da Fila", () => {
  it("⭐ mensagem fromMe GENUÍNA → carimba a conversa como respondida pelo celular", async () => {
    const cap: Captura = { conversationUpdates: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap, false), SESSION, envelopeFromMe, "req-1");
    expect(cap.rpcs).toContain("fn_marcar_respondida_pelo_celular");
    // Depois do carimbo de sempre (last_outbound_at), nunca no lugar dele.
    expect(cap.rpcs.indexOf("fn_mark_conversation_message")).toBeGreaterThanOrEqual(0);
    expect(cap.rpcs.indexOf("fn_marcar_respondida_pelo_celular")).toBeGreaterThan(
      cap.rpcs.indexOf("fn_mark_conversation_message"),
    );
  });

  it("CONTROLE: eco do próprio envio do CRM (já registrado) → NÃO carimba", async () => {
    const cap: Captura = { conversationUpdates: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap, true), SESSION, envelopeFromMe, "req-2");
    expect(cap.rpcs).not.toContain("fn_marcar_respondida_pelo_celular");
  });
});
