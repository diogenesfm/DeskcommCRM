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
 * LIMPAR CONVERSA (docs/specs/menu-do-botao-direito.md). A regra de quais
 * mensagens entram mora em `fn_limpar_conversa` e é provada no banco
 * (`tests/invariants/conversa-do-usuario.test.ts`); aqui: papel, visibilidade,
 * desfazer, prévia e auditoria.
 *
 * ─── SABOTAGEM (linha para reverter: `route.ts`) ────────────────────────────
 * - Trocar `requireRole("manager")` por "agent": cai "só gerente limpa".
 * - Tirar o compare-and-set da prévia: cai "a prévia da última recebida vira ocultada".
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSA = "22222222-2222-4222-8222-222222222222";

let visivel: { id: string } | null;
let chamadas: Array<{ f: string; a: Record<string, unknown> }>;
let ultima: Record<string, unknown> | null;
let previas: Array<{ mudanca: Record<string, unknown>; filtros: Record<string, unknown> }>;

beforeEach(() => {
  vi.clearAllMocks();
  visivel = { id: CONVERSA };
  chamadas = [];
  previas = [];
  ultima = { id: "m1", direction: "inbound", body: "oi", type: "text", metadata: {}, revoked_at: null };
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  } as Awaited<ReturnType<typeof requireRole>>);
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: visivel, error: null }) };
  vi.mocked(createClient).mockResolvedValue({ from: () => q } as unknown as Awaited<ReturnType<typeof createClient>>);
  vi.mocked(createAdminClient).mockReturnValue({
    rpc: async (f: string, a: Record<string, unknown>) => {
      chamadas.push({ f, a });
      return { data: 3, error: null };
    },
    from: (tabela: string) => {
      if (tabela === "messages") {
        const m = { select: () => m, eq: () => m, order: () => m, limit: () => m, maybeSingle: async () => ({ data: ultima }) };
        return m;
      }
      const reg = { mudanca: {} as Record<string, unknown>, filtros: {} as Record<string, unknown> };
      const c = {
        update: (mudanca: Record<string, unknown>) => {
          reg.mudanca = mudanca;
          previas.push(reg);
          return c;
        },
        eq: (k: string, v: unknown) => {
          reg.filtros[k] = v;
          return c;
        },
        then: (r: (v: { error: null }) => unknown) => r({ error: null }),
      };
      return c;
    },
  } as unknown as ReturnType<typeof createAdminClient>);
});

const enviar = (corpo: unknown) =>
  POST(
    new NextRequest(`http://localhost/api/v1/conversations/${CONVERSA}/limpar`, {
      method: "POST",
      body: JSON.stringify(corpo),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: CONVERSA }) },
  );

describe("POST /conversations/:id/limpar", () => {
  it("só gerente limpa: chama a função, troca a prévia e audita", async () => {
    const r = await enviar({});
    expect(r.status).toBe(200);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
    expect(chamadas).toEqual([
      {
        f: "fn_limpar_conversa",
        a: { p_organization_id: ORG, p_conversation_id: CONVERSA, p_user_id: "u1", p_desfazer: false },
      },
    ]);
    expect(previas).toEqual([
      {
        mudanca: { last_message_preview: "Mensagem ocultada no CRM" },
        filtros: { id: CONVERSA, organization_id: ORG, last_message_preview: "oi" },
      },
    ]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.cleared", metadata: { mensagens: 3 } }),
    );
  });

  it("desfazer devolve a prévia e audita", async () => {
    const r = await enviar({ desfazer: true });
    expect(r.status).toBe(200);
    expect(chamadas[0]?.a.p_desfazer).toBe(true);
    expect(previas[0]).toEqual({
      mudanca: { last_message_preview: "oi" },
      filtros: { id: CONVERSA, organization_id: ORG, last_message_preview: "Mensagem ocultada no CRM" },
    });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(expect.objectContaining({ action: "conversation.clear_undone" }));
  });

  it("última mensagem enviada não mexe na prévia", async () => {
    ultima = { id: "m2", direction: "outbound", body: "olá", type: "text", metadata: {}, revoked_at: null };
    await enviar({});
    expect(previas).toEqual([]);
  });

  it("conversa invisível é 404 e não chama a função", async () => {
    visivel = null;
    expect((await enviar({})).status).toBe(404);
    expect(chamadas).toEqual([]);
  });

  it("corpo inválido é 422", async () => {
    expect((await enviar({ desfazer: "sim" })).status).toBe(422);
    expect(chamadas).toEqual([]);
  });
});
