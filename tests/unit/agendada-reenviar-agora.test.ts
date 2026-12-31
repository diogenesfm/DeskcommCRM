/**
 * "Reenviar agora" de um agendamento que não saiu (29/12/2026): a rota decide
 * entre o reenvio da mensagem que falhou e a volta para a fila do cron.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ID = "11111111-1111-4111-8111-111111111111";
const st = vi.hoisted(() => ({
  papel: "agent",
  numeroDeOutro: false,
  acesso: { data: [{ can_reply: true }], error: null } as { data: unknown; error: unknown },
  agendamento: null as Record<string, unknown> | null,
  mensagem: null as Record<string, unknown> | null,
  outras: [] as Array<{ id: string; metadata: Record<string, unknown> }>,
  lidas: [] as Array<{ tabela: string; eqs: unknown[][] }>,
  escritas: [] as Array<{ tabela: string; payload: Record<string, unknown>; eqs: unknown[][] }>,
  retry: vi.fn(async (_req: unknown, _ctx: { params: Promise<{ id: string }> }) => Response.json({ data: { status: "sent" } })),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: { id: "eu" }, org: { orgId: "org-1", role: st.papel } }),
}));
vi.mock("@/lib/channels/numero-do-atendente", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  quadroDoNumero: async () => ({
    leitura: "ok",
    quadro: { roteamentoPorVendedor: st.numeroDeOutro, atendenteRespondePelaSessao: false, atendenteTemNumero: true },
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/app/api/v1/messages/[id]/retry/route", () => ({ POST: st.retry }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => st.acesso,
    from: (tabela: string) => {
      const c = { tabela, eqs: [] as unknown[][] };
      st.lidas.push(c);
      const q = {
        select: () => q,
        eq: (...a: unknown[]) => (c.eqs.push(a), q),
        maybeSingle: async () => ({ data: tabela === "messages" ? st.mensagem : st.agendamento, error: null }),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => ({
      // A busca por outro anexo do mesmo envio ainda em falha.
      select: () => {
        const q = { eq: () => q, neq: async () => ({ data: st.outras, error: null }) };
        return q;
      },
      update: (payload: Record<string, unknown>) => {
        const c = { tabela, payload, eqs: [] as unknown[][] };
        st.escritas.push(c);
        const q = {
          eq: (...a: unknown[]) => (c.eqs.push(a), q),
          select: () => q,
          maybeSingle: async () => ({ data: { id: ID }, error: null }),
          then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok),
        };
        return q;
      },
    }),
  }),
}));

import { POST } from "@/app/api/v1/mensagens-agendadas/[id]/reenviar/route";
import { idDaOcorrencia } from "@/lib/agendamento-mensagem/envio";
import { registrarReenvioDoAgendamento } from "@/lib/agendamento-mensagem/reenvio";

const chamar = () =>
  POST(new NextRequest("http://x/", { method: "POST", body: "{}" }), { params: Promise.resolve({ id: ID }) });
const ag = (over = {}) => ({
  id: ID,
  status: "falhou",
  motivo: "envio_recusado",
  message_id: null,
  recorrencia: "nenhuma",
  scheduled_at: "2026-12-28T23:30:00+00:00",
  channel_session_id: "canal-1",
  created_by_user_id: "eu",
  contato: { is_anonymized: false },
  ...over,
});

beforeEach(() => {
  st.papel = "agent";
  st.acesso = { data: [{ can_reply: true }], error: null };
  st.agendamento = ag();
  st.mensagem = null;
  st.outras = [];
  st.lidas.length = 0;
  st.escritas.length = 0;
  st.retry.mockClear();
});

describe("POST /mensagens-agendadas/[id]/reenviar", () => {
  it("a mensagem existe e falhou: vai pelo reenvio da própria mensagem, sem mexer na fila", async () => {
    st.mensagem = { id: ID, status: "failed" };
    expect((await chamar()).status).toBe(200);
    expect(await st.retry.mock.calls[0]![1].params).toEqual({ id: ID });
    expect(st.escritas).toEqual([]);
  });

  it("série: procura a mensagem da ocorrência, não a do agendamento", async () => {
    st.agendamento = ag({ recorrencia: "diaria" });
    await chamar();
    const lida = st.lidas.find((l) => l.tabela === "messages")!;
    expect(lida.eqs).toContainEqual(["id", idDaOcorrencia(ID, "2026-12-28T23:30:00+00:00")]);
    expect(lida.eqs).toContainEqual(["organization_id", "org-1"]);
  });

  it("parou antes de virar mensagem: volta para a fila agora, em nome de quem apertou", async () => {
    st.agendamento = ag({ status: "cancelada", motivo: "numero_desconectado" });
    const res = await chamar();
    expect((await res.json()).data).toEqual({ id: ID, status: "agendada" });
    expect(st.retry).not.toHaveBeenCalled();
    expect(st.escritas[0]!.payload).toMatchObject({ status: "agendada", motivo: null, created_by_user_id: "eu" });
    expect(st.escritas[0]!.eqs).toContainEqual(["organization_id", "org-1"]);
    expect(st.escritas[0]!.eqs).toContainEqual(["status", "cancelada"]);
  });

  it("⭐ parou no meio dos anexos: volta com a mesma data, para não repetir o que já saiu", async () => {
    st.agendamento = ag({ status: "falhou", message_id: null, recorrencia: "diaria" });
    st.mensagem = { id: "primeira", status: "sent" };
    expect((await chamar()).status).toBe(200);
    expect(st.retry).not.toHaveBeenCalled();
    expect(st.escritas[0]!.payload).toMatchObject({ status: "agendada", scheduled_at: "2026-12-28T23:30:00+00:00" });
  });

  it.each([
    ["ainda agendada", ag({ status: "agendada", motivo: null }), null],
    ["cancelada por uma pessoa", ag({ status: "cancelada", motivo: "cancelada_pelo_atendente" }), null],
    ["já enviada", ag({ status: "encaminhada", motivo: null, message_id: ID }), { id: ID, status: "sent" }],
    ["contato anonimizado", ag({ contato: { is_anonymized: true } }), { id: ID, status: "failed" }],
  ])("recusa: %s", async (_nome, agendamento, mensagem) => {
    st.agendamento = agendamento;
    st.mensagem = mensagem;
    expect((await chamar()).status).toBe(409);
    expect(st.retry).not.toHaveBeenCalled();
    expect(st.escritas).toEqual([]);
  });

  it.each([
    ["só visualiza a conexão", { data: [{ can_reply: false }], error: null }],
    ["a permissão não pôde ser lida", { data: null, error: { message: "x" } }],
    ["sem resposta da permissão", { data: [], error: null }],
  ])("⭐ volta para a fila recusada: %s", async (_nome, acesso) => {
    st.acesso = acesso;
    expect((await chamar()).status).toBe(403);
    expect(st.escritas).toEqual([]);
  });

  it("de outra pessoa: atendente não devolve à fila; gestor devolve", async () => {
    st.agendamento = ag({ created_by_user_id: "outra" });
    expect((await chamar()).status).toBe(403);
    expect(st.escritas).toEqual([]);
    st.papel = "manager";
    expect((await chamar()).status).toBe(200);
  });

  it("agendamento que a pessoa não enxerga: 404", async () => {
    st.agendamento = null;
    expect((await chamar()).status).toBe(404);
  });
});

describe("registrarReenvioDoAgendamento", () => {
  const meta = { source: "scheduled_message", scheduled_message_id: ID };

  it("envio único: a linha que falhou passa a encaminhada", async () => {
    await registrarReenvioDoAgendamento("org-1", { id: "m-1", sent_via: "automation", metadata: { ...meta, idempotency_key: `scheduled:${ID}` } });
    expect(st.escritas.map((e) => e.tabela)).toEqual(["mensagens_agendadas"]);
    expect(st.escritas[0]!.payload).toMatchObject({ status: "encaminhada", message_id: "m-1", motivo: null });
    expect(st.escritas[0]!.eqs).toContainEqual(["status", "falhou"]);
  });

  it("⭐ outro anexo ainda em falha: continua falhou e passa a apontar para ele", async () => {
    st.outras = [{ id: "m-2", metadata: {} }];
    await registrarReenvioDoAgendamento("org-1", { id: "m-1", sent_via: "automation", metadata: { ...meta, idempotency_key: `scheduled:${ID}` } });
    expect(st.escritas[0]!.payload).toMatchObject({ status: "falhou", message_id: "m-2" });
  });

  it("série: corrige só a ocorrência que falhou", async () => {
    const data = "2026-12-28T23:30:00+00:00";
    await registrarReenvioDoAgendamento("org-1", { id: "m-1", sent_via: "automation", metadata: { ...meta, idempotency_key: `scheduled:${ID}:${data}` } });
    for (const [tabela, coluna] of [["mensagens_agendadas", "scheduled_at"], ["mensagens_agendadas_envios", "prevista_para"]]) {
      expect(st.escritas.find((e) => e.tabela === tabela)!.eqs).toContainEqual([coluna, data]);
    }
  });

  it("mensagem que não é de agendamento não toca em nada", async () => {
    await registrarReenvioDoAgendamento("org-1", { id: "m-1", sent_via: "system", metadata: meta });
    expect(st.escritas).toEqual([]);
  });
});
