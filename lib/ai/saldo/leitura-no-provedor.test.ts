import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  linhas: [] as Record<string, unknown>[],
  erro: null as { message: string } | null,
  filtros: [] as [string, unknown][],
  warn: vi.fn(),
}));

vi.mock("@/lib/crypto/aes_gcm", () => ({ byteaToBuffer: () => Buffer.from(""), decryptKey: () => "chave-secreta" }));
vi.mock("@/lib/logger", () => ({ logger: { warn: estado.warn, info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (estado.filtros.push([c, v]), q),
        in: () => q,
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: estado.linhas, error: estado.erro }).then(ok),
      };
      return q;
    },
  }),
}));

import { limparLeiturasGuardadas, saldosLidosNoProvedor } from "./leitura-no-provedor";

const credencial = (provider: string, d: Record<string, unknown> = {}) => ({
  id: `cred-${provider}`,
  provider,
  base_url: null,
  updated_at: "2026-12-26T00:00:00Z",
  api_key_encrypted: "",
  api_key_iv: "",
  api_key_tag: "",
  ...d,
});
const responde = (corpo: unknown, status = 200) => {
  const f = vi.fn(async () => new Response(JSON.stringify(corpo), { status }));
  vi.stubGlobal("fetch", f);
  return f;
};

beforeEach(() => {
  limparLeiturasGuardadas();
  estado.linhas = [];
  estado.erro = null;
  estado.filtros = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("saldo lido no provedor", () => {
  it("OpenRouter: comprado menos usado, em centavos, com a chave só no cabeçalho", async () => {
    estado.linhas = [credencial("openrouter")];
    const f = responde({ data: { total_credits: 100.5, total_usage: 25.75 } });
    expect(await saldosLidosNoProvedor("org-a")).toEqual(new Map([["openrouter", 7475]]));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/credits");
    expect(init).toMatchObject({ redirect: "error", headers: { Authorization: "Bearer chave-secreta" } });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(estado.filtros).toContainEqual(["organization_id", "org-a"]);
  });

  it("DeepSeek: usa o saldo em dólar", async () => {
    estado.linhas = [credencial("deepseek")];
    const f = responde({ is_available: true, balance_infos: [{ currency: "USD", total_balance: "12.34" }] });
    expect(await saldosLidosNoProvedor("org-a")).toEqual(new Map([["deepseek", 1234]]));
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("https://api.deepseek.com/user/balance");
  });

  it("DeepSeek com dinheiro em yuan não vira número em dólar", async () => {
    estado.linhas = [credencial("deepseek")];
    responde({
      is_available: true,
      balance_infos: [
        { currency: "CNY", total_balance: "110.00" },
        { currency: "USD", total_balance: "0.00" },
      ],
    });
    expect((await saldosLidosNoProvedor("org-a")).size).toBe(0);
  });

  it("sem permissão, formato estranho ou rede fora: não há leitura, e a chave não vai ao log", async () => {
    estado.linhas = [credencial("openrouter")];
    responde({ error: { code: 403, message: "chave-secreta" } }, 403);
    expect((await saldosLidosNoProvedor("org-a")).size).toBe(0);

    limparLeiturasGuardadas();
    responde({ data: {} });
    expect((await saldosLidosNoProvedor("org-a")).size).toBe(0);

    limparLeiturasGuardadas();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("falhou com chave-secreta")));
    expect((await saldosLidosNoProvedor("org-a")).size).toBe(0);

    expect(estado.warn).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(estado.warn.mock.calls)).not.toContain("chave-secreta");
  });

  it("não chama o provedor com duas chaves ativas nem com endereço próprio", async () => {
    const f = responde({ data: { total_credits: 1, total_usage: 0 } });
    estado.linhas = [credencial("openrouter"), credencial("openrouter", { id: "outra" })];
    expect((await saldosLidosNoProvedor("org-a")).size).toBe(0);
    estado.linhas = [credencial("openrouter", { base_url: "https://proxy.exemplo.com/v1" })];
    expect((await saldosLidosNoProvedor("org-a")).size).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });

  it("guarda a leitura por alguns minutos, e a chave trocada lê de novo", async () => {
    estado.linhas = [credencial("openrouter")];
    const f = responde({ data: { total_credits: 10, total_usage: 0 } });
    await saldosLidosNoProvedor("org-a");
    await saldosLidosNoProvedor("org-a");
    expect(f).toHaveBeenCalledTimes(1);
    estado.linhas = [credencial("openrouter", { updated_at: "2026-12-26T01:00:00Z" })];
    await saldosLidosNoProvedor("org-a");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("banco fora do ar não derruba a tela", async () => {
    estado.erro = { message: "x" };
    expect((await saldosLidosNoProvedor("org-a")).size).toBe(0);
  });
});
