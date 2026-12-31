/**
 * Agendar e editar um agendamento é escrever ao cliente: quem só VISUALIZA a
 * conexão não faz nenhum dos dois. A escrita é do service role, então a RLS não
 * segura; quem segura é a conferência na rota.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ID = "11111111-1111-4111-8111-111111111111";
const st = vi.hoisted(() => ({ podeResponder: true, numeroDeOutro: false, escritas: [] as string[], payloads: [] as Array<Record<string, unknown>> }));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: { id: "eu" }, org: { orgId: "org-1", role: "agent" } }),
}));
vi.mock("@/lib/channels/numero-do-atendente", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  quadroDoNumero: async () => ({
    leitura: "ok",
    quadro: { roteamentoPorVendedor: st.numeroDeOutro, atendenteRespondePelaSessao: false, atendenteTemNumero: true },
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: [{ can_reply: st.podeResponder }], error: null }),
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: { id: ID, contact_id: "c-1", channel_session_id: "canal-1" }, error: null }),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const fim = async () => ({ data: { id: ID, status: "agendada" }, error: null });
      const q = { eq: () => q, or: () => q, select: () => q, single: fim, maybeSingle: fim };
      return {
        select: () => q,
        insert: () => (st.escritas.push("insert"), q),
        update: (p: Record<string, unknown>) => (st.escritas.push("update"), st.payloads.push(p), q),
      };
    },
  }),
}));

import { PATCH } from "@/app/api/v1/mensagens-agendadas/[id]/route";
import { POST } from "@/app/api/v1/mensagens-agendadas/route";

const corpo = {
  body: "Lembrete",
  inicio_local: "2099-01-10T09:00",
  recorrencia: "nenhuma",
  tz: "America/Sao_Paulo",
  se_desconectado: "esperar",
};
const pedido = (method: string, extra = {}) =>
  new NextRequest("http://x/", { method, body: JSON.stringify({ ...corpo, ...extra }) });
const criar = () => POST(pedido("POST", { conversation_id: ID }));
const editar = () => PATCH(pedido("PATCH"), { params: Promise.resolve({ id: ID }) });

beforeEach(() => {
  st.podeResponder = true;
  st.numeroDeOutro = false;
  st.payloads.length = 0;
  st.escritas.length = 0;
});

describe.each([
  ["criar", criar, "insert"],
  ["editar", editar, "update"],
])("%s agendamento", (_nome, chamar, escrita) => {
  it("quem só visualiza a conexão recebe 403 e nada é gravado", async () => {
    st.podeResponder = false;
    const res = await chamar();
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("sem_permissao_de_resposta");
    expect(st.escritas).toEqual([]);
  });

  it("conversa no número de outro atendente: 409, como no envio direto", async () => {
    st.numeroDeOutro = true;
    expect((await chamar()).status).toBe(409);
    expect(st.escritas).toEqual([]);
  });

  it("quem responde pela conexão grava", async () => {
    expect((await chamar()).status).toBe(200);
    expect(st.escritas).toEqual([escrita]);
  });
});

it("quem edita passa a responder pela mensagem", async () => {
  await editar();
  expect(st.payloads[0]).toMatchObject({ body: "Lembrete", created_by_user_id: "eu" });
});
