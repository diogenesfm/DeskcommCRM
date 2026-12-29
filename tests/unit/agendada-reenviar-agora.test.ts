/**
 * "Reenviar agora" de um agendamento que não saiu (29/12/2026): a rota decide
 * entre o reenvio da mensagem que falhou e a volta para a fila do cron.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ID = "11111111-1111-4111-8111-111111111111";
const st = vi.hoisted(() => ({
  agendamento: null as Record<string, unknown> | null,
  mensagem: null as Record<string, unknown> | null,
  lidas: [] as Array<{ tabela: string; eqs: unknown[][] }>,
  escritas: [] as Array<{ tabela: string; payload: Record<string, unknown>; eqs: unknown[][] }>,
  retry: vi.fn(async (_req: unknown, _ctx: { params: Promise<{ id: string }> }) => Response.json({ data: { status: "sent" } })),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: { id: "eu" }, org: { orgId: "org-1", role: "agent" } }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/app/api/v1/messages/[id]/retry/route", () => ({ POST: st.retry }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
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
  contato: { is_anonymized: false },
  ...over,
});

beforeEach(() => {
  st.agendamento = ag();
  st.mensagem = null;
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
