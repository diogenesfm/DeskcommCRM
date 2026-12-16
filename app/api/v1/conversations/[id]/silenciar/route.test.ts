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
 * SILENCIAR POR PESSOA (docs/specs/menu-do-botao-direito.md, migration 9632).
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
    new NextRequest(`http://localhost/api/v1/conversations/${CONVERSA}/silenciar`, {
      method: "POST",
      body: JSON.stringify(corpo),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: CONVERSA }) },
  );

describe("POST /conversations/:id/silenciar", () => {
  it("grava a linha de quem pediu, com 'sempre' = infinity, e audita", async () => {
    const r = await enviar({ duracao: "sempre" });
    expect(r.status).toBe(200);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("agent");
    expect(gravacoes).toHaveLength(1);
    expect(gravacoes[0]).toMatchObject({
      tabela: "conversa_do_usuario",
      onConflict: "conversation_id,user_id",
      valor: { organization_id: ORG, conversation_id: CONVERSA, user_id: "u1", silenciada_ate: "infinity" },
    });
    expect(gravacoes[0]?.valor).not.toHaveProperty("favorita_em");
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.muted", resourceId: CONVERSA, metadata: { duracao: "sempre" } }),
    );
  });

  it("8 horas grava um prazo no futuro", async () => {
    const antes = Date.now();
    await enviar({ duracao: "8h" });
    const ate = Date.parse(String(gravacoes[0]?.valor.silenciada_ate));
    expect(ate - antes).toBeGreaterThanOrEqual(8 * 3600 * 1000 - 1000);
    expect(ate - antes).toBeLessThanOrEqual(8 * 3600 * 1000 + 5000);
  });

  it("null reativa", async () => {
    const r = await enviar({ duracao: null });
    expect(r.status).toBe(200);
    expect(gravacoes[0]?.valor.silenciada_ate).toBeNull();
    expect(vi.mocked(audit)).toHaveBeenCalledWith(expect.objectContaining({ action: "conversation.unmuted" }));
  });

  it("duração fora da lista é 422", async () => {
    expect((await enviar({ duracao: "1ano" })).status).toBe(422);
    expect(gravacoes).toEqual([]);
  });

  it("conversa que a pessoa não vê é 404", async () => {
    visivel = null;
    expect((await enviar({ duracao: "8h" })).status).toBe(404);
    expect(gravacoes).toEqual([]);
  });
});
