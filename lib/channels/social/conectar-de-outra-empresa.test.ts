import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => "chave",
  encryptWebhookSecret: async () => "cifra",
}));
vi.mock("@/lib/channels/health", () => ({ resolverSaudeDaConexaoRemovida: vi.fn() }));
vi.mock("../zernio/credentials", () => ({ zernioBaseUrl: () => "https://zernio.test" }));

import { connectSocialInbox as conectar } from "./store";

const conta = "a".repeat(24);
let canais: Record<string, unknown>[] = [];
const gravou = vi.fn();

function banco() {
  const db = {
    from(tabela: string) {
      const filtros: Record<string, unknown> = {};
      const fora: Record<string, unknown> = {};
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => ((filtros[k] = v), q),
        is: () => q,
        limit: () => q,
        neq: (k: string, v: unknown) => ((fora[k] = v), q),
        insert: (v: unknown) => (gravou(v), q),
        update: (v: unknown) => (gravou(v), q),
        maybeSingle: async () => ({
          data: tabela === "channel_integrations" ? { profile_id: "p", credential_encrypted: "x" } : null,
          error: null,
        }),
        then: (ok: (r: unknown) => void) =>
          ok({ data: canais.filter((c) => Object.entries(filtros).every(([k, v]) => c[k] === v) && Object.entries(fora).every(([k, v]) => c[k] !== v)), error: null }),
      };
      return q;
    },
  };
  return db as never;
}
const canal = (dados: Record<string, unknown>) => ({
  id: "ch", provider: "zernio_social", organization_id: "org-2", zernio_account_id: "b".repeat(24),
  display_name: "instagram · loja", status: "WORKING", metadata: {}, updated_at: "2026-12-27T00:00:00Z", ...dados,
});

beforeEach(() => {
  gravou.mockClear();
  vi.stubGlobal("fetch", h.fetch);
  h.fetch.mockResolvedValue(
    new Response(JSON.stringify({ accounts: [{ _id: conta, platform: "instagram", isActive: true, profileId: "p", username: "loja" }] })),
  );
});

it.each([
  ["a mesma conta", { zernio_account_id: conta, display_name: "instagram · outro nome" }],
  ["o mesmo perfil da rede com outro código de conta", {}],
])("não liga %s de outra empresa", async (_caso, dados) => {
  canais = [canal(dados)];
  await expect(conectar(banco(), "org-1", conta, "https://crm.test")).rejects.toMatchObject({ status: 409 });
  expect(gravou).not.toHaveBeenCalled();
});

it("a conta que já é desta empresa pode religar, mesmo com o perfil ligado errado em outra", async () => {
  canais = [canal({}), canal({ id: "meu", organization_id: "org-1", zernio_account_id: conta, metadata: { social_webhook_id: "w" } })];
  await expect(conectar(banco(), "org-1", conta, "https://crm.test")).resolves.toEqual({ channel_id: "meu", already_connected: true });
});
