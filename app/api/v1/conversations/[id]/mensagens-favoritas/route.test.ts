import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

import { GET } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/channels/acesso-ao-canal", () => ({ registrarAcessoDoAdminAoPrivado: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSA = "22222222-2222-4222-8222-222222222222";

let conversa: unknown;
let linhas: unknown[];
let filtros: Record<string, unknown>;

const m = (id: string, extra: Record<string, unknown> = {}) => ({
  messages: { id, sent_at: "2026-12-01T12:00:00Z", direction: "inbound", type: "text", body: id, revoked_at: null, metadata: {}, ...extra },
});

beforeEach(() => {
  conversa = { channel_session_id: "s1", contacts: { is_personal: false, personal_owner_user_id: null } };
  linhas = [];
  filtros = {};
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "agent" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createClient).mockResolvedValue({
    from: (tabela: string) => {
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => {
          if (tabela === "mensagens_favoritas") filtros[c] = v;
          return q;
        },
        order: () => q,
        limit: async () => ({ data: linhas, error: null }),
        maybeSingle: async () => ({ data: conversa, error: null }),
      };
      return q;
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
});

const ler = () =>
  GET(new NextRequest(`http://localhost/api/v1/conversations/${CONVERSA}/mensagens-favoritas`), {
    params: Promise.resolve({ id: CONVERSA }),
  });

describe("GET /conversations/:id/mensagens-favoritas", () => {
  it("devolve só as de quem pede, sem apagada nem oculta, e sem o cartão cru do contato", async () => {
    linhas = [
      m("a"),
      m("apagada", { revoked_at: "2026-12-02T00:00:00Z" }),
      m("oculta", { metadata: { crm_hidden_at: "2026-12-02T00:00:00Z" } }),
      m("cartao", { type: "contact", body: "BEGIN:VCARD" }),
      m("foto", { type: "image", body: null }),
    ];
    const corpo = (await (await ler()).json()) as { data: Array<{ id: string; body: string }> };
    expect(corpo.data.map((x) => [x.id, x.body])).toEqual([["a", "a"], ["cartao", ""], ["foto", ""]]);
    expect(filtros).toEqual({ organization_id: ORG, conversation_id: CONVERSA, user_id: "u1" });
  });

  it("conversa invisível ou pessoal de outra pessoa é 404", async () => {
    conversa = null;
    expect((await ler()).status).toBe(404);
    conversa = { channel_session_id: "s1", contacts: { is_personal: true, personal_owner_user_id: "outra" } };
    expect((await ler()).status).toBe(404);
  });
});
