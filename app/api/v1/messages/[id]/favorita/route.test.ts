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
 * MENSAGEM FAVORITA (docs/specs/acoes-da-mensagem.md).
 *
 * ─── SABOTAGEM (linha para reverter: `route.ts`) ──────────────────────────
 * - Apagar sem `.eq("user_id", …)`: cai "tira só a própria estrela".
 * - Tirar `podeVerPessoal`: cai "contato pessoal de outra pessoa é 404".
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSA = "22222222-2222-4222-8222-222222222222";
const MENSAGEM = "33333333-3333-4333-8333-333333333333";

let visivel: unknown;
let gravou: Record<string, unknown> | null;
let apagou: Record<string, unknown> | null;

const mensagem = (contacts: unknown = { is_personal: false, personal_owner_user_id: null }) => ({
  id: MENSAGEM,
  conversation_id: CONVERSA,
  conversations: { contacts },
});

beforeEach(() => {
  vi.clearAllMocks();
  visivel = mensagem();
  gravou = null;
  apagou = null;
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "agent" },
  } as Awaited<ReturnType<typeof requireRole>>);
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: visivel, error: null }) };
  vi.mocked(createClient).mockResolvedValue({ from: () => q } as unknown as Awaited<ReturnType<typeof createClient>>);
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => ({
      upsert: async (valor: Record<string, unknown>) => ((gravou = valor), { error: null }),
      delete: () => {
        const filtros: Record<string, unknown> = {};
        apagou = filtros;
        const alvo = {
          eq: (c: string, v: unknown) => ((filtros[c] = v), alvo),
          then: (ok: (v: unknown) => void) => ok({ error: null }),
        };
        return alvo;
      },
    }),
  } as unknown as ReturnType<typeof createAdminClient>);
});

const enviar = (corpo: unknown, id = MENSAGEM) =>
  POST(
    new NextRequest(`http://localhost/api/v1/messages/${id}/favorita`, {
      method: "POST",
      body: JSON.stringify(corpo),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id }) },
  );

describe("POST /messages/:id/favorita", () => {
  it("grava a estrela de quem pediu, na conversa da mensagem", async () => {
    expect((await enviar({ favorita: true })).status).toBe(200);
    expect(gravou).toEqual({ organization_id: ORG, message_id: MENSAGEM, conversation_id: CONVERSA, user_id: "u1" });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(expect.objectContaining({ action: "message.favorited" }));
  });

  it("tira só a própria estrela", async () => {
    expect((await enviar({ favorita: false })).status).toBe(200);
    expect(apagou).toEqual({ organization_id: ORG, message_id: MENSAGEM, user_id: "u1" });
  });

  it("mensagem invisível e contato pessoal de outra pessoa são 404; corpo ou id inválido é 422", async () => {
    visivel = null;
    expect((await enviar({ favorita: true })).status).toBe(404);
    visivel = mensagem({ is_personal: true, personal_owner_user_id: "outra" });
    expect((await enviar({ favorita: true })).status).toBe(404);
    expect((await enviar({ favorita: 1 })).status).toBe(422);
    expect((await enviar({ favorita: true }, "x")).status).toBe(422);
    expect(gravou).toBeNull();
  });
});
