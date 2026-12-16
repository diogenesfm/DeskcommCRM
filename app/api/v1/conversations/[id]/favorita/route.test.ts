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
 * FAVORITA POR PESSOA (docs/specs/menu-do-botao-direito.md, migration 9632).
 *
 * ─── SABOTAGEM (linha para reverter: `route.ts`) ──────────────────────────
 * - Gravar com o id de outra pessoa ou sem a organização: cai "grava a linha de quem pediu".
 * - Pular a leitura pela sessão: cai "conversa que a pessoa não vê é 404".
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSA = "22222222-2222-4222-8222-222222222222";

let visivel: { id: string } | null;
let gravacoes: Array<{ tabela: string; valor: Record<string, unknown>; onConflict: string }>;

beforeEach(() => {
  vi.clearAllMocks();
  visivel = { id: CONVERSA };
  gravacoes = [];
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "agent" },
  } as Awaited<ReturnType<typeof requireRole>>);
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: visivel, error: null }) };
  vi.mocked(createClient).mockResolvedValue({ from: () => q } as unknown as Awaited<ReturnType<typeof createClient>>);
  vi.mocked(createAdminClient).mockReturnValue({
    from: (tabela: string) => ({
      upsert: async (valor: Record<string, unknown>, o: { onConflict: string }) => {
        gravacoes.push({ tabela, valor, onConflict: o.onConflict });
        return { error: null };
      },
    }),
  } as unknown as ReturnType<typeof createAdminClient>);
});

const enviar = (corpo: unknown) =>
  POST(
    new NextRequest(`http://localhost/api/v1/conversations/${CONVERSA}/favorita`, {
      method: "POST",
      body: JSON.stringify(corpo),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: CONVERSA }) },
  );

describe("POST /conversations/:id/favorita", () => {
  it("favorita grava a data só na linha de quem pediu e audita", async () => {
    const r = await enviar({ favorita: true });
    expect(r.status).toBe(200);
    expect(gravacoes[0]).toMatchObject({
      tabela: "conversa_do_usuario",
      valor: { organization_id: ORG, conversation_id: CONVERSA, user_id: "u1" },
    });
    expect(typeof gravacoes[0]?.valor.favorita_em).toBe("string");
    expect(gravacoes[0]?.valor).not.toHaveProperty("silenciada_ate");
    expect(vi.mocked(audit)).toHaveBeenCalledWith(expect.objectContaining({ action: "conversation.favorited" }));
  });

  it("desfavoritar grava null", async () => {
    await enviar({ favorita: false });
    expect(gravacoes[0]?.valor.favorita_em).toBeNull();
    expect(vi.mocked(audit)).toHaveBeenCalledWith(expect.objectContaining({ action: "conversation.unfavorited" }));
  });

  it("corpo inválido é 422 e conversa invisível é 404", async () => {
    expect((await enviar({ favorita: "sim" })).status).toBe(422);
    visivel = null;
    expect((await enviar({ favorita: true })).status).toBe(404);
    expect(gravacoes).toEqual([]);
  });
});
