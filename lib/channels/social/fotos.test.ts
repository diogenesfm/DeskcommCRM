import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
const creds = vi.hoisted(() => vi.fn());
vi.mock("../zernio/credentials", async (original) => ({
  ...(await original<object>()),
  zernioBaseUrl: () => "https://zernio.test/api",
  zernioCredsForAccountId: creds,
}));

import { socialAdapter } from "./adapter";

const conta = { organizationId: "org-a", sessionRef: "conta-1" };
const responde = (...paginas: unknown[]) => {
  const f = vi.fn();
  for (const p of paginas) f.mockResolvedValueOnce(new Response(JSON.stringify(p)));
  vi.stubGlobal("fetch", f);
  return f;
};

beforeEach(() => creds.mockResolvedValue({ accountId: "conta-1", apiKey: "chave", baseUrl: "", source: "session" }));
afterEach(() => vi.unstubAllGlobals());

describe("fotos dos participantes das redes sociais", () => {
  it("junta as páginas e devolve a foto por participante, sem quem não tem", async () => {
    const f = responde(
      {
        data: [
          { participantId: "p1", participantPicture: "https://cdn.test/1.jpg" },
          { participantId: "p2", participantPicture: null },
        ],
        pagination: { hasMore: true, nextCursor: "c/2" },
      },
      { data: [{ participantId: "p3", participantPicture: "https://cdn.test/3.jpg" }, {}], pagination: { hasMore: false, nextCursor: null } },
    );
    expect(await socialAdapter.fetchParticipantPictures!(conta)).toEqual(
      new Map([["p1", "https://cdn.test/1.jpg"], ["p3", "https://cdn.test/3.jpg"]]),
    );
    expect(f.mock.calls.map((c) => c[0])).toEqual([
      "https://zernio.test/api/v1/inbox/conversations?accountId=conta-1&limit=100",
      "https://zernio.test/api/v1/inbox/conversations?accountId=conta-1&limit=100&cursor=c%2F2",
    ]);
    expect(creds).toHaveBeenCalledWith(expect.anything(), { organizationId: "org-a", accountId: "conta-1" });
  });

  it("para na quinta página, mesmo que o provedor diga que há mais", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ data: [], pagination: { hasMore: true, nextCursor: "x" } })));
    vi.stubGlobal("fetch", f);
    await socialAdapter.fetchParticipantPictures!(conta);
    expect(f).toHaveBeenCalledTimes(5);
  });

  it("sem credencial, não chama o provedor", async () => {
    creds.mockResolvedValue(null);
    const f = responde();
    expect((await socialAdapter.fetchParticipantPictures!(conta)).size).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });

  it("endereço interno na foto é recusado antes de qualquer download", async () => {
    const f = responde();
    await expect(socialAdapter.fetchInboundMedia!({ ...conta, url: "http://169.254.169.254/foto.jpg" })).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
});
