import { describe, expect, it, vi } from "vitest";

/**
 * A leitura de rota pública com cookie de sessão passa pela porta das permissões
 * (docs/specs/permissoes-por-cargo.md). Com a sessão vencida, ela continua
 * pública como antes: quem decide a autenticação é a própria rota, não um 401
 * do proxy.
 */
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  }),
}));

async function pedir(url: string, method = "GET") {
  const { proxy } = await import("@/proxy");
  const { NextRequest } = await import("next/server");
  return proxy(new NextRequest(url, { method, headers: { cookie: "sb-deskcomm-auth=vencida" } }));
}

describe("proxy: leitura pública com sessão vencida", () => {
  it("leitura_segue_publica", async () => {
    const r = await pedir("https://crm.exemplo/api/v1/metrics/funil");
    expect(r.status).not.toBe(401);
  });

  it("escrita_continua_pedindo_sessao", async () => {
    const r = await pedir("https://crm.exemplo/api/v1/messages", "POST");
    expect(r.status).toBe(401);
  });
});
