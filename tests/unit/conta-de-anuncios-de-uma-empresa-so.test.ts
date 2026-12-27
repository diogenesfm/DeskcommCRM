import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ usos: [] as { organization_id: string }[], gravou: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({ id: "u1", support: null }),
  resolveActiveOrg: async () => ({ orgId: "org-1", role: "admin" }),
  mfaEmDivida: async () => false,
}));
vi.mock("@/lib/auth/pode-administrar-empresa", () => ({ podeAdministrarEmpresa: () => true }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/webhooks/secrets", () => ({ encryptWebhookSecret: async () => "cifra" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: { id: "linha-1" }, error: null }),
        upsert: async (v: unknown) => (h.gravou(v), { error: null }),
        then: (ok: (r: unknown) => void) => ok({ data: h.usos, error: null }),
      };
      return q;
    },
  }),
}));

import { updateAdInsightsConnection } from "@/app/actions/settings/updateAdInsightsConnection";

const pedido = { platform: "meta_ads" as const, default_account_id: "act_123" };

beforeEach(() => h.gravou.mockClear());

it("a conta de anúncios que já é de outra empresa não é gravada", async () => {
  h.usos = [{ organization_id: "org-1" }, { organization_id: "org-2" }];
  expect(await updateAdInsightsConnection(pedido)).toEqual({ ok: false, error: "conta_de_outra_empresa" });
  expect(h.gravou).not.toHaveBeenCalled();
});

it("salvar de novo a própria conta continua valendo", async () => {
  h.usos = [{ organization_id: "org-1" }];
  expect(await updateAdInsightsConnection(pedido)).toEqual({ ok: true });
  expect(h.gravou).toHaveBeenCalledWith(expect.objectContaining({ organization_id: "org-1", default_account_id: "act_123" }));
});
