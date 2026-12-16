import { afterEach, describe, expect, it, vi } from "vitest";

import { WahaClient } from "@/lib/waha/client";

/** "Sair do grupo" (docs/specs/menu-do-botao-direito.md): o endpoint e a guarda do jid. */
describe("WahaClient.sairDoGrupo", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("POST em /api/{sessão}/groups/{grupo}/leave com a chave", async () => {
    const fetchFalso = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchFalso);
    await new WahaClient("http://waha:3000", "chave").sairDoGrupo("kobogo", "120363@g.us");
    const [url, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://waha:3000/api/kobogo/groups/120363%40g.us/leave");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["X-Api-Key"]).toBe("chave");
  });

  it("recusa jid de pessoa sem chamar o WAHA", async () => {
    const fetchFalso = vi.fn();
    vi.stubGlobal("fetch", fetchFalso);
    await expect(new WahaClient("http://waha:3000", "chave").sairDoGrupo("kobogo", "5562999@c.us")).rejects.toThrow(
      "waha_leave_nao_e_grupo",
    );
    expect(fetchFalso).not.toHaveBeenCalled();
  });

  it("status de erro vira waha_leave_<status>", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    await expect(new WahaClient("http://waha:3000", "chave").sairDoGrupo("kobogo", "1@g.us")).rejects.toThrow(
      "waha_leave_404",
    );
  });
});
