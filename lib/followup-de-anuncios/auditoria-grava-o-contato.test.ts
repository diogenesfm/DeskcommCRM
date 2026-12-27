import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";

const runModelCall = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({ result: { toolCalls: [] } })));
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({ runModelCall, tool: (x: unknown) => x }));
vi.mock("./playbook", () => ({ lerPlaybookAtivo: async () => null, blocoDoPlaybook: () => "" }));

import { rodarAuditoria } from "./auditoria";
import { configPadrao } from "./config";

it("a chamada da auditoria grava o contato da conversa: é o que liga o gasto ao atendente", async () => {
  const tabelas: Record<string, unknown[]> = {
    conversations: [{ id: "conv", contact_id: "contato-1", assigned_to_user_id: "ana", contacts: { source: null, source_metadata: null, is_personal: false, is_anonymized: false } }],
    messages: [
      { id: "m2", direction: "outbound", type: "text", body: "oi", created_at: "2026-12-21T10:01:00Z" },
      { id: "m1", direction: "inbound", type: "text", body: "olá", created_at: "2026-12-21T10:00:00Z" },
    ],
  };
  const admin = {
    from: (tabela: string) => {
      const resposta = { data: tabelas[tabela] ?? [], error: null };
      const q: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown) => Promise.resolve(resposta).then(ok),
        maybeSingle: async () => ({ data: null, error: null }),
      };
      for (const m of ["select", "eq", "neq", "gte", "order", "limit", "upsert"]) q[m] = () => q;
      return q;
    },
  } as unknown as SupabaseClient;

  await rodarAuditoria(
    admin,
    { ...configPadrao("org"), auditoria_origens: "todos" },
    { pool: {} as never, llm: {} as never },
    new Date("2026-12-21T12:00:00Z"),
  );
  expect(runModelCall.mock.calls[0]![2]).toMatchObject({ tenantId: "org", leadId: "contato-1", purpose: "auditoria_de_atendimento" });
});
