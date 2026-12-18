// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * A COR DO CANAL (docs/specs/cor-e-logo-do-canal.md) — só administrador, só
 * `#RRGGBB` ou nula, sempre dentro da empresa de quem pede, e com auditoria.
 */

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL = "22222222-2222-4222-8222-222222222222";
const EU = "55555555-5555-4555-8555-555555555555";

type Linha = { cor: string | null } | null;
const atualizacoes: Array<Record<string, unknown>> = [];
const filtros: Array<[string, unknown]> = [];

function banco(antes: Linha) {
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => {
      let payload: Record<string, unknown> | null = null;
      const q = {
        select: () => q,
        update: (p: Record<string, unknown>) => {
          payload = p;
          atualizacoes.push(p);
          return q;
        },
        eq: (col: string, v: unknown) => {
          filtros.push([col, v]);
          return q;
        },
        is: () => q,
        maybeSingle: async () => ({
          data: antes === null ? null : payload ? { id: CANAL, ...payload } : antes,
          error: null,
        }),
      };
      return q;
    },
  } as never);
}

function pedido(corpo: unknown, id = CANAL) {
  const req = new NextRequest(`http://localhost/api/v1/channel-sessions/${id}/aparencia`, {
    method: "PATCH",
    body: JSON.stringify(corpo),
  });
  return [req, { params: Promise.resolve({ id }) }] as const;
}

beforeEach(() => {
  vi.clearAllMocks();
  atualizacoes.length = 0;
  filtros.length = 0;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: EU },
    org: { orgId: ORG, role: "admin" },
  } as never);
});

describe("PATCH /api/v1/channel-sessions/[id]/aparencia", () => {
  it("quem não é administrador recebe a recusa e nada é gravado", async () => {
    banco({ cor: null });
    vi.mocked(requireRole).mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) } as never);
    const { PATCH } = await import("./route");
    const r = await PATCH(...pedido({ cor: "#123456" }));
    expect(r.status).toBe(403);
    expect(atualizacoes).toHaveLength(0);
  });

  it("grava a cor dentro da empresa de quem pede e registra na auditoria", async () => {
    banco({ cor: null });
    const { PATCH } = await import("./route");
    const r = await PATCH(...pedido({ cor: "#AA00cc" }));
    expect(r.status).toBe(200);
    expect(atualizacoes).toEqual([{ cor: "#aa00cc" }]);
    expect(filtros).toContainEqual(["organization_id", ORG]);
    expect(filtros).toContainEqual(["id", CANAL]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.appearance_updated",
        organizationId: ORG,
        resourceId: CANAL,
        metadata: expect.objectContaining({ campo: "cor", de: null, para: "#aa00cc" }),
      }),
    );
  });

  it("cor nula volta ao visual de sempre", async () => {
    banco({ cor: "#123456" });
    const { PATCH } = await import("./route");
    const r = await PATCH(...pedido({ cor: null }));
    expect(r.status).toBe(200);
    expect(atualizacoes).toEqual([{ cor: null }]);
  });

  it("cor fora de #RRGGBB, ou campo a mais, é recusada sem tocar o banco", async () => {
    banco({ cor: null });
    const { PATCH } = await import("./route");
    for (const corpo of [{ cor: "red" }, { cor: "#123456;x" }, { cor: "#123456", logo_caminho: "x" }, {}]) {
      const r = await PATCH(...pedido(corpo));
      expect(r.status).toBe(422);
    }
    expect(atualizacoes).toHaveLength(0);
  });

  it("canal de outra empresa ou inexistente: 404", async () => {
    banco(null);
    const { PATCH } = await import("./route");
    const r = await PATCH(...pedido({ cor: "#123456" }));
    expect(r.status).toBe(404);
    expect(atualizacoes).toHaveLength(0);
  });

  it("mesma cor de antes: responde sem gravar nem auditar", async () => {
    banco({ cor: "#123456" });
    const { PATCH } = await import("./route");
    const r = await PATCH(...pedido({ cor: "#123456" }));
    expect(r.status).toBe(200);
    expect(atualizacoes).toHaveLength(0);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });
});
