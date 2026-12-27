import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A foto do contato de Instagram/Facebook: vem da lista de conversas do canal,
 * pelo participante da `social_identity`, e desce pelo download protegido do adapter.
 */
const CONTATO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DIA = 86_400_000;

const h = vi.hoisted(() => ({
  fotos: vi.fn(),
  baixar: vi.fn(),
  upload: vi.fn(),
  updates: [] as Record<string, unknown>[],
  selecao: [] as unknown[][],
  contatos: [] as Record<string, unknown>[],
  conversa: null as unknown,
}));

vi.mock("@/lib/env", () => ({ env: { INTERNAL_CRON_SECRET: "segredo", INTERNAL_SECRET: "segredo" } }));
vi.mock("@/lib/channels", () => ({
  DEFAULT_CHANNEL_PROVIDER: "waha",
  CHANNEL_SESSION_REF_COLUMNS: "provider",
  resolveSessionRef: (s: { ref?: string }) => s.ref ?? null,
  getAdapter: () => ({ fetchParticipantPictures: h.fotos, fetchInboundMedia: h.baixar }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      const dados = tabela === "contacts" ? h.contatos : tabela === "conversations" ? h.conversa : [];
      const cadeia = (resposta: unknown): Record<string, unknown> =>
        new Proxy({}, {
          get(_t, prop) {
            if (prop === "then") return (ok: (v: unknown) => unknown) => Promise.resolve(resposta).then(ok);
            if (prop === "maybeSingle") return async () => resposta;
            return (...a: unknown[]) => {
              if (tabela === "contacts") h.selecao.push([prop, ...a]);
              return cadeia(resposta);
            };
          },
        });
      return {
        select: () => cadeia({ data: dados, error: null }),
        update: (patch: Record<string, unknown>) => (h.updates.push(patch), cadeia({ data: [{ id: CONTATO }], error: null })),
      };
    },
    storage: { from: () => ({ upload: h.upload }) },
  }),
}));

import { POST } from "@/app/api/v1/cron/contact-avatars/route";

const contato = (d: object = {}) => ({
  id: CONTATO, organization_id: ORG, wa_identity: null, wa_lid: null, phone_number: null,
  avatar_storage_path: null, social_identity: "instagram:conta-1:p1", ...d,
});
const rodar = async () => {
  const r = await POST(
    new Request("http://localhost/api/v1/cron/contact-avatars", { method: "POST", headers: { authorization: "Bearer segredo" } }) as never,
  );
  return (await r.json()).data;
};
const idadeDoCarimbo = () => Date.now() - Date.parse(h.updates[0]!.avatar_updated_at as string);

beforeEach(() => {
  vi.clearAllMocks();
  h.updates.length = 0;
  h.selecao.length = 0;
  h.contatos = [contato()];
  h.conversa = { channel_sessions: { provider: "zernio_social", ref: "conta-1", status: "WORKING", archived_at: null } };
  h.fotos.mockResolvedValue(new Map([["p1", "https://cdn.test/1.jpg"]]));
  h.baixar.mockResolvedValue({ buffer: Buffer.from([1, 2, 3]), mime: "image/webp" });
  h.upload.mockResolvedValue({ error: null });
  vi.stubGlobal("fetch", vi.fn());
});

describe("cron de fotos: contato de rede social", () => {
  it("baixa pelo adapter e guarda no mesmo lugar das outras fotos", async () => {
    expect(await rodar()).toMatchObject({ updated: 1 });
    expect(h.baixar).toHaveBeenCalledWith({ organizationId: ORG, sessionRef: "conta-1", url: "https://cdn.test/1.jpg" });
    expect(h.upload).toHaveBeenCalledWith(`${ORG}/avatars/${CONTATO}.jpg`, expect.any(Buffer), { contentType: "image/webp", upsert: true });
    expect(h.updates).toEqual([expect.objectContaining({ avatar_storage_path: `${ORG}/avatars/${CONTATO}.jpg` })]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a seleção inclui a identidade social e segue sem contato anonimizado", async () => {
    await rodar();
    expect(h.selecao).toContainEqual(["or", expect.stringContaining("social_identity.not.is.null")]);
    expect(h.selecao).toContainEqual(["eq", "is_anonymized", false]);
  });

  it("dois contatos da mesma conta: uma leitura só da lista", async () => {
    h.contatos = [contato(), contato({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", social_identity: "instagram:conta-1:p2" })];
    expect(await rodar()).toMatchObject({ updated: 1, no_picture: 1 });
    expect(h.fotos).toHaveBeenCalledTimes(1);
  });

  it("sem foto ou link vencido: tenta de novo em um dia, não em sete", async () => {
    h.fotos.mockResolvedValue(new Map());
    expect(await rodar()).toMatchObject({ no_picture: 1 });
    expect(idadeDoCarimbo()).toBeGreaterThan(5.9 * DIA);
    expect(idadeDoCarimbo()).toBeLessThan(6.1 * DIA);

    h.updates.length = 0;
    h.fotos.mockResolvedValue(new Map([["p1", "https://cdn.test/1.jpg"]]));
    h.baixar.mockRejectedValue(new Error("HTTP 403"));
    expect(await rodar()).toMatchObject({ failed: 1 });
    expect(idadeDoCarimbo()).toBeGreaterThan(5.9 * DIA);
  });

  it("identidade de outra conta não pede foto a esta", async () => {
    h.contatos = [contato({ social_identity: "instagram:outra:p1" })];
    expect(await rodar()).toMatchObject({ no_picture: 1 });
    expect(h.fotos).not.toHaveBeenCalled();
  });

  it("o que não é imagem comum não é guardado", async () => {
    h.baixar.mockResolvedValue({ buffer: Buffer.from("<svg/>"), mime: "image/svg+xml" });
    expect(await rodar()).toMatchObject({ failed: 1 });
    expect(h.upload).not.toHaveBeenCalled();
  });
});
