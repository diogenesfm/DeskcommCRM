import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

import { GET, PATCH } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

/**
 * AS CORES DAS CATEGORIAS (docs/specs/categorias-de-contato.md).
 *
 * Todo atendente LÊ as cores (a etiqueta aparece na lista de todos); só o
 * administrador da empresa GRAVA. A gravação mexe só em
 * `settings.crm.cores_das_categorias` e preserva o resto de `settings`.
 *
 * ─── SABOTAGEM (linha para reverter: `route.ts`) ────────────────────────────
 * - Trocar o `requireRole("admin")` do PATCH por "agent": cai "só o admin grava".
 * - Gravar `settings` sem espalhar o anterior: cai "preserva o resto".
 */

const ORG = "11111111-1111-4111-8111-111111111111";

let settingsGravados: Record<string, unknown>;
let escritas: Array<Record<string, unknown>>;

function clienteAdmin() {
  return {
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: { settings: settingsGravados }, error: null }),
        update: (mudanca: Record<string, unknown>) => {
          escritas.push(mudanca);
          return q;
        },
        then: (resolve: (v: { error: null }) => unknown) => resolve({ error: null }),
      };
      return q;
    },
  };
}

const patch = (corpo: unknown) =>
  PATCH(
    new NextRequest("http://localhost/api/v1/settings/cores-das-categorias", {
      method: "PATCH",
      body: JSON.stringify(corpo),
      headers: { "content-type": "application/json" },
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  escritas = [];
  settingsGravados = { crm: { outra_opcao: true, cores_das_categorias: { spam: "#111111" } }, routing: { x: 1 } };
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "admin" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createAdminClient).mockReturnValue(clienteAdmin() as unknown as ReturnType<typeof createAdminClient>);
  vi.mocked(audit).mockResolvedValue(undefined);
});

describe("GET /settings/cores-das-categorias", () => {
  it("qualquer atendente lê; o que falta vem do padrão", async () => {
    const r = await GET();
    expect(r.status).toBe(200);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("agent");
    const corpo = (await r.json()) as { data: Record<string, string> };
    expect(corpo.data).toEqual({ spam: "#111111", equipe: "#3B82F6", fornecedor: "#F59E0B" });
  });
});

describe("PATCH /settings/cores-das-categorias", () => {
  it("só o admin grava, e preserva o resto de settings", async () => {
    const r = await patch({ spam: "#ff0000", equipe: "#00ff00", fornecedor: "#0000FF" });
    expect(r.status).toBe(200);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("admin");
    expect(escritas).toEqual([
      {
        settings: {
          routing: { x: 1 },
          crm: {
            outra_opcao: true,
            cores_das_categorias: { spam: "#FF0000", equipe: "#00FF00", fornecedor: "#0000FF" },
          },
        },
      },
    ]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "settings.category_colors_updated", organizationId: ORG }),
    );
  });

  it("cor fora do formato #RRGGBB: 422 e nada gravado", async () => {
    const r = await patch({ spam: "red", equipe: "#00ff00", fornecedor: "#0000FF" });
    expect(r.status).toBe(422);
    expect(escritas).toEqual([]);
  });

  it("papel sem permissão: a resposta do requireRole volta sem gravar", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as Awaited<ReturnType<typeof requireRole>>);
    const r = await patch({ spam: "#ff0000", equipe: "#00ff00", fornecedor: "#0000FF" });
    expect(r.status).toBe(403);
    expect(escritas).toEqual([]);
  });
});
