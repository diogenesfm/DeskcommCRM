import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

/**
 * BLOQUEAR O NÚMERO (docs/specs/acoes-da-mensagem.md).
 *
 * ─── SABOTAGEM (linha para reverter: `route.ts`) ──────────────────────────
 * - Tirar a conferência do motivo no desbloqueio: cai "quem pediu PARAR".
 * - Tirar `.eq("blocked_reason", "manual")` da escrita: cai "desbloqueia só o manual".
 * - Gravar sem a organização: cai "bloqueia e zera as não lidas".
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSA = "22222222-2222-4222-8222-222222222222";
const CONTATO = "33333333-3333-4333-8333-333333333333";

type Contato = { is_blocked: boolean; blocked_reason: string | null; is_personal?: boolean; personal_owner_user_id?: string };
let conversa: { contact_id: string | null; is_group: boolean; contacts: Contato | null } | null;
let mudou: Array<{ id: string }>;
let escritas: Array<{ tabela: string; mudanca: Record<string, unknown>; filtros: Record<string, unknown> }>;

const comContato = (is_blocked: boolean, blocked_reason: string | null) => ({
  contact_id: CONTATO,
  is_group: false,
  contacts: { is_blocked, blocked_reason },
});

beforeEach(() => {
  vi.clearAllMocks();
  conversa = comContato(false, null);
  mudou = [{ id: CONTATO }];
  escritas = [];
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "agent" },
  } as Awaited<ReturnType<typeof requireRole>>);
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: conversa, error: null }) };
  vi.mocked(createClient).mockResolvedValue({ from: () => q } as unknown as Awaited<ReturnType<typeof createClient>>);
  vi.mocked(createAdminClient).mockReturnValue({
    from: (tabela: string) => ({
      update: (mudanca: Record<string, unknown>) => {
        const filtros: Record<string, unknown> = {};
        escritas.push({ tabela, mudanca, filtros });
        const alvo = {
          eq: (c: string, v: unknown) => ((filtros[c] = v), alvo),
          gt: (c: string, v: unknown) => ((filtros[c] = v), alvo),
          select: async () => ({ data: mudou, error: null }),
          then: (ok: (v: unknown) => void) => ok({ error: null }),
        };
        return alvo;
      },
    }),
  } as unknown as ReturnType<typeof createAdminClient>);
});

const enviar = (corpo: unknown) =>
  POST(
    new NextRequest(`http://localhost/api/v1/conversations/${CONVERSA}/bloqueio`, {
      method: "POST",
      body: JSON.stringify(corpo),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: CONVERSA }) },
  );

describe("POST /conversations/:id/bloqueio", () => {
  it("atendente bloqueia e zera as não lidas, com auditoria", async () => {
    expect((await enviar({ bloqueado: true })).status).toBe(200);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("agent");
    expect(escritas[0]).toMatchObject({
      tabela: "contacts",
      mudanca: { is_blocked: true, blocked_reason: "manual" },
      filtros: { organization_id: ORG, id: CONTATO, is_blocked: false },
    });
    expect(escritas[1]).toMatchObject({
      tabela: "conversations",
      mudanca: { unread_count_for_assignee: 0 },
      filtros: { organization_id: ORG, contact_id: CONTATO },
    });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(expect.objectContaining({ action: "contact.blocked" }));
  });

  it("desbloqueia só o manual", async () => {
    conversa = comContato(true, "manual");
    expect((await enviar({ bloqueado: false })).status).toBe(200);
    expect(escritas).toHaveLength(1);
    expect(escritas[0]).toMatchObject({
      mudanca: { is_blocked: false, blocked_reason: null },
      filtros: { organization_id: ORG, is_blocked: true, blocked_reason: "manual" },
    });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(expect.objectContaining({ action: "contact.unblocked" }));
  });

  it("quem pediu PARAR não é desbloqueado pelo atendente", async () => {
    conversa = comContato(true, "stop_keyword");
    expect((await enviar({ bloqueado: false })).status).toBe(403);
    expect(escritas).toEqual([]);
  });

  it("se o motivo mudou no meio (PARAR chegando), nada é desfeito", async () => {
    conversa = comContato(true, "manual");
    mudou = [];
    expect((await enviar({ bloqueado: false })).status).toBe(409);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("contato pessoal de outra pessoa é 404", async () => {
    conversa = {
      ...comContato(false, null),
      contacts: { is_blocked: false, blocked_reason: null, is_personal: true, personal_owner_user_id: "outra" },
    };
    expect((await enviar({ bloqueado: true })).status).toBe(404);
    expect(escritas).toEqual([]);
  });

  it("grupo é 409, conversa invisível é 404, corpo inválido é 422; repetir não grava", async () => {
    conversa = { ...comContato(false, null), is_group: true };
    expect((await enviar({ bloqueado: true })).status).toBe(409);
    conversa = null;
    expect((await enviar({ bloqueado: true })).status).toBe(404);
    expect((await enviar({ bloqueado: "sim" })).status).toBe(422);
    conversa = comContato(true, "manual");
    expect((await enviar({ bloqueado: true })).status).toBe(200);
    expect(escritas).toEqual([]);
  });
});
