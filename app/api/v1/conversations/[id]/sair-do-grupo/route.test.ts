import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { lerSessaoDoHistorico } from "@/lib/channels/historico/previa";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getAdapter } from "@/lib/channels";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/channels/historico/previa", () => ({ lerSessaoDoHistorico: vi.fn() }));
vi.mock("@/lib/channels", () => ({ getAdapter: vi.fn() }));

/**
 * SAIR DO GRUPO (docs/specs/menu-do-botao-direito.md): sai de verdade no WhatsApp.
 *
 * ─── SABOTAGEM (linha para reverter: `route.ts`) ────────────────────────────
 * - Trocar `requireRole("manager")` por "agent": cai "gerente sai do grupo".
 * - Tirar a checagem de grupo: cai "conversa de pessoa é 422" (o canal nem é chamado).
 * - Tirar a checagem de `leaveGroup`: cai "canal que não sai de grupo é 422".
 * - Auditar antes do canal confirmar: cai "canal recusou é 502 e não audita".
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSA = "22222222-2222-4222-8222-222222222222";
const GRUPO = "120363000000000000@g.us";

let conversa: Record<string, unknown> | null;
const leaveGroup = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  conversa = {
    id: CONVERSA,
    is_group: true,
    group_chat_id: GRUPO,
    channel_session_id: "s1",
    channel_sessions: { provider: "canal-com-grupos" },
  };
  leaveGroup.mockResolvedValue(undefined);
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  } as Awaited<ReturnType<typeof requireRole>>);
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: conversa, error: null }) };
  vi.mocked(createClient).mockResolvedValue({ from: () => q } as unknown as Awaited<ReturnType<typeof createClient>>);
  vi.mocked(createAdminClient).mockReturnValue({} as ReturnType<typeof createAdminClient>);
  vi.mocked(lerSessaoDoHistorico).mockResolvedValue({ guardarHistorico: true, nomeNoCanal: "kobogo" });
  vi.mocked(getAdapter).mockReturnValue({ leaveGroup } as unknown as ReturnType<typeof getAdapter>);
});

const enviar = () =>
  POST(new NextRequest(`http://localhost/api/v1/conversations/${CONVERSA}/sair-do-grupo`, { method: "POST" }), {
    params: Promise.resolve({ id: CONVERSA }),
  });

describe("POST /conversations/:id/sair-do-grupo", () => {
  it("gerente sai do grupo: chama o canal com a sessão e o grupo e audita", async () => {
    const r = await enviar();
    expect(r.status).toBe(200);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
    expect(vi.mocked(getAdapter)).toHaveBeenCalledWith("canal-com-grupos");
    expect(leaveGroup).toHaveBeenCalledWith({ sessionRef: "kobogo", groupChatId: GRUPO });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.left_group", resourceId: CONVERSA, organizationId: ORG }),
    );
  });

  it("conversa de pessoa é 422 e o canal nem é chamado", async () => {
    conversa = { ...conversa, is_group: false, group_chat_id: null };
    expect((await enviar()).status).toBe(422);
    expect(leaveGroup).not.toHaveBeenCalled();
  });

  it("canal que não sai de grupo é 422", async () => {
    vi.mocked(getAdapter).mockReturnValue({} as unknown as ReturnType<typeof getAdapter>);
    expect((await enviar()).status).toBe(422);
  });

  it("canal desconhecido é 422", async () => {
    vi.mocked(getAdapter).mockImplementation(() => {
      throw new Error("unknown_channel_provider");
    });
    expect((await enviar()).status).toBe(422);
    expect(leaveGroup).not.toHaveBeenCalled();
  });

  it("canal recusou é 502 e não audita", async () => {
    leaveGroup.mockRejectedValue(new Error("recusou"));
    expect((await enviar()).status).toBe(502);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("número indisponível é 503", async () => {
    vi.mocked(lerSessaoDoHistorico).mockResolvedValue(null);
    expect((await enviar()).status).toBe(503);
  });

  it("conversa invisível é 404", async () => {
    conversa = null;
    expect((await enviar()).status).toBe(404);
  });
});
