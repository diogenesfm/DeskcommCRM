import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { lerSessaoDoHistorico } from "@/lib/channels/historico/previa";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getWahaClient } from "@/lib/waha/client";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/channels/historico/previa", () => ({ lerSessaoDoHistorico: vi.fn() }));
vi.mock("@/lib/waha/client", () => ({ getWahaClient: vi.fn() }));

/**
 * SAIR DO GRUPO (docs/specs/menu-do-botao-direito.md): sai de verdade no WhatsApp.
 *
 * ─── SABOTAGEM (linha para reverter: `route.ts`) ────────────────────────────
 * - Trocar `requireRole("manager")` por "agent": cai "gerente sai do grupo".
 * - Tirar a checagem de grupo: cai "conversa de pessoa é 422" (o WAHA nem é chamado).
 * - Auditar antes do WAHA confirmar: cai "WAHA recusou é 502 e não audita".
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSA = "22222222-2222-4222-8222-222222222222";
const GRUPO = "120363000000000000@g.us";

let conversa: Record<string, unknown> | null;
const sairDoGrupo = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  conversa = {
    id: CONVERSA,
    is_group: true,
    group_chat_id: GRUPO,
    channel_session_id: "s1",
    channel_sessions: { provider: "waha" },
  };
  sairDoGrupo.mockResolvedValue(undefined);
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
  vi.mocked(getWahaClient).mockReturnValue({ sairDoGrupo } as unknown as ReturnType<typeof getWahaClient>);
});

const enviar = () =>
  POST(new NextRequest(`http://localhost/api/v1/conversations/${CONVERSA}/sair-do-grupo`, { method: "POST" }), {
    params: Promise.resolve({ id: CONVERSA }),
  });

describe("POST /conversations/:id/sair-do-grupo", () => {
  it("gerente sai do grupo: chama o WAHA com a sessão e o grupo e audita", async () => {
    const r = await enviar();
    expect(r.status).toBe(200);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
    expect(sairDoGrupo).toHaveBeenCalledWith("kobogo", GRUPO);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.left_group", resourceId: CONVERSA, organizationId: ORG }),
    );
  });

  it("conversa de pessoa é 422 e o WAHA nem é chamado", async () => {
    conversa = { ...conversa, is_group: false, group_chat_id: null };
    expect((await enviar()).status).toBe(422);
    expect(sairDoGrupo).not.toHaveBeenCalled();
  });

  it("grupo de canal oficial (não WAHA) é 422", async () => {
    conversa = { ...conversa, channel_sessions: { provider: "meta_cloud" } };
    expect((await enviar()).status).toBe(422);
    expect(sairDoGrupo).not.toHaveBeenCalled();
  });

  it("WAHA recusou é 502 e não audita", async () => {
    sairDoGrupo.mockRejectedValue(new Error("waha_leave_500"));
    expect((await enviar()).status).toBe(502);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("número indisponível é 503", async () => {
    vi.mocked(getWahaClient).mockReturnValue(null);
    expect((await enviar()).status).toBe(503);
  });

  it("conversa invisível é 404", async () => {
    conversa = null;
    expect((await enviar()).status).toBe(404);
  });
});
