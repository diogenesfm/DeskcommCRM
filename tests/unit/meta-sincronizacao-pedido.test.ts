import { beforeEach, describe, expect, it, vi } from "vitest";

/** O pedido de contatos e histórico à Meta: uma vez só por conexão, por isso cada regra conta. */

const ordem: string[] = [];
const gravar = vi.fn(async (_alvo: unknown, m: { zerar?: boolean; campos?: Record<string, unknown> }) => {
  ordem.push(`${m.zerar ? "zerar+" : ""}gravar:${Object.keys(m.campos ?? {}).join(",")}`);
  return true;
});
vi.mock("@/lib/channels/meta/sincronizacao-estado", () => ({
  gravarEstadoDaSincronizacao: (a: unknown, m: never) => gravar(a, m),
}));

import { partesAPedir, pedirSincronizacao } from "@/lib/channels/meta/sincronizacao";

let recusar: string[];
beforeEach(() => {
  ordem.length = 0;
  recusar = [];
  gravar.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const { sync_type } = JSON.parse(String(init.body)) as { sync_type: string };
      ordem.push(`pedir:${sync_type}`);
      expect(url).toMatch(/\/555\/smb_app_data$/);
      return recusar.includes(sync_type)
        ? new Response(JSON.stringify({ error: { message: "fora do prazo" } }), { status: 400 })
        : new Response("{}", { status: 200 });
    }),
  );
});
const base = {
  organizationId: "o",
  channelSessionId: "c",
  phoneNumberId: "555",
  token: "t",
  partes: ["contatos", "historico"] as const,
  enderecoRegistrado: true,
  conexaoNova: true,
};

describe("pedirSincronizacao", () => {
  it("contatos antes do histórico, e zera só no primeiro aceite", async () => {
    expect(await pedirSincronizacao(base)).toEqual({ contatos: null, historico: null });
    expect(ordem).toEqual([
      "pedir:smb_app_state_sync",
      "zerar+gravar:contatos_aceito_em,contatos_erro",
      "pedir:history",
      "gravar:historico_aceito_em,historico_erro",
    ]);
  });

  it("contatos recusados não impedem o histórico, e o motivo fica gravado", async () => {
    recusar = ["smb_app_state_sync"];
    expect(await pedirSincronizacao(base)).toEqual({ contatos: "fora do prazo", historico: null });
    expect(gravar.mock.calls[1]![1]).toMatchObject({
      zerar: true,
      campos: { contatos_erro: "fora do prazo", historico_erro: null },
    });
  });

  it("tudo recusado não zera: pode ser quem refez a janela sem ter desconectado", async () => {
    recusar = ["smb_app_state_sync", "history"];
    await pedirSincronizacao(base);
    expect(ordem.filter((o) => o.includes("zerar") || o.includes("aceito"))).toEqual([]);
    expect(
      partesAPedir({ historico_aceito_em: "x", contatos_aceito_em: "x", historico_erro: "fora do prazo" }),
    ).toEqual(["historico"]);
  });

  it("sem endereço registrado NÃO pede: o pedido único iria para outro lugar", async () => {
    const r = await pedirSincronizacao({ ...base, enderecoRegistrado: false });
    expect(fetch).not.toHaveBeenCalled();
    expect(r.historico).toBe("endereco_nao_registrado");
  });

  it("repetição pede só o que falta e não zera o andamento", async () => {
    await pedirSincronizacao({ ...base, conexaoNova: false, partes: partesAPedir({ contatos_aceito_em: "2026-12-19" }) });
    expect(ordem).toEqual(["pedir:history", "gravar:historico_aceito_em,historico_erro"]);
  });

  it("rede fora não lança", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("x"))));
    expect((await pedirSincronizacao(base)).historico).toBe("rede indisponível");
  });
});
