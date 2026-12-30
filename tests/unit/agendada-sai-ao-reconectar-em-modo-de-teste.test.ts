/**
 * O motor que manda a fila quando a conexão volta usa a mesma régua do envio: o
 * modo de teste do canal segura a IA e as regras, não o que uma pessoa agendou.
 */
import type pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";

import { redriveQueued } from "@/lib/agent-engine/edge/crm/session-reconciler";
import { createLogger } from "@/lib/agent-engine/obs/logger";

afterEach(() => vi.restoreAllMocks());

async function rodar(sent_via: string, message_metadata: Record<string, unknown>, integracao_liberada = false) {
  const envio = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json({ id: { id: "3EB0AGENDADA" } }));
  const updates: string[] = [];
  const pool = {
    query: vi.fn(async (sql: string) => {
      if (/count\(\*\)/i.test(sql)) return { rows: [{ n: "0" }] };
      if (/select\s+m\.id/i.test(sql)) {
        return {
          rows: [
            {
              id: "m-1", organization_id: "org-1", conversation_id: "conv-1", contact_id: "c-1", body: "Lembrete",
              sent_via, waha_session_name: "default", wa_identity: null, wa_lid: null,
              phone_number: "+5531999998888", is_group: false, group_chat_id: null,
            },
          ],
        };
      }
      if (/select\s+s\.metadata/i.test(sql)) {
        // A coluna tem de ser pedida: sem ela no SELECT, em produção viria `undefined`.
        return {
          rows: [
            {
              metadata: { ai_gate: "allowlist", ai_gate_mode: "pre_go_live", ai_test_phone_numbers: [] },
              phone_number: "+5531999998888", operante: true, conversation_status: "open", message_metadata,
              ...(/m\.sent_via/.test(sql) ? { sent_via } : {}),
              ...(/s\.is_private and s\.integracoes_leem and s\.integracoes_enviam/.test(sql) ? { integracao_liberada } : {}),
            },
          ],
        };
      }
      if (/update\s+messages/i.test(sql)) updates.push(sql);
      return { rows: [{ id: "m-1" }] };
    }),
  };
  await redriveQueued(
    pool as unknown as pg.Pool,
    { wahaBaseUrl: "http://127.0.0.1:9999", wahaApiKey: "k", intervalMs: 1, redriveMinAgeMs: 0, redriveBatchSize: 10, redriveSpacingMs: 0 },
    createLogger(),
  );
  return { saiu: envio.mock.calls.length > 0, bloqueada: updates.some((u) => u.includes("pre_go_live")) };
}

const AGENDADA = { source: "scheduled_message", scheduled_message_id: "ag-1" };

describe("fila ao reconectar, com o canal em modo de teste", () => {
  it("⭐ a agendada por uma pessoa sai", async () => {
    expect(await rodar("automation", AGENDADA)).toEqual({ saiu: true, bloqueada: false });
  });

  it.each([
    ["⭐ a da integração sai pela conexão privada que o admin liberou", "system", true, true],
    ["a da integração, sem a chave, continua bloqueada", "system", false, false],
    ["a da IA continua bloqueada mesmo com a chave ligada", "ai", true, false],
    ["a da regra continua bloqueada mesmo com a chave ligada", "automation", true, false],
  ])("%s", async (_nome, via, liberada, sai) => {
    expect(await rodar(via, {}, liberada)).toEqual({ saiu: sai, bloqueada: !sai });
  });

  it.each([
    ["regra de automação", "automation", {}],
    ["IA", "ai", {}],
    ["integração que se diz agendada", "system", AGENDADA],
  ])("%s continua bloqueada", async (_nome, via, metadata) => {
    expect(await rodar(via, metadata)).toEqual({ saiu: false, bloqueada: true });
  });
});
