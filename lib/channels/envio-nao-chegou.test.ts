import { describe, expect, it } from "vitest";
import { envioNaoChegouAoCanal, esperaParaCanalInalcancavel } from "./envio-nao-chegou";

/** Monta o erro como o `fetch` do Node lança: TypeError("fetch failed") com a causa real. */
function falhaDoFetch(code: string, encadeado = false): Error {
  const raiz = Object.assign(new Error(`connect ${code} 172.18.0.5:3000`), { code });
  const meio = encadeado ? Object.assign(new Error("intermediário"), { cause: raiz }) : raiz;
  return Object.assign(new TypeError("fetch failed"), { cause: meio });
}

describe("envioNaoChegouAoCanal", () => {
  it.each(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"])(
    "%s acontece antes de conectar: o pedido não chegou",
    (code) => {
      expect(envioNaoChegouAoCanal(falhaDoFetch(code))).toBe(true);
    },
  );

  it("acha o código numa causa encadeada", () => {
    expect(envioNaoChegouAoCanal(falhaDoFetch("ECONNREFUSED", true))).toBe(true);
  });

  it.each(["ECONNRESET", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "EPIPE"])(
    "%s pode acontecer depois de o pedido sair: não afirma nada",
    (code) => {
      expect(envioNaoChegouAoCanal(falhaDoFetch(code))).toBe(false);
    },
  );

  it("estouro do tempo de resposta e HTTP do transporte não afirmam nada", () => {
    expect(envioNaoChegouAoCanal(new Error("waha_timeout: o WAHA não respondeu em 15000ms"))).toBe(false);
    expect(envioNaoChegouAoCanal(new Error("waha_500"))).toBe(false);
    expect(envioNaoChegouAoCanal(new Error("waha_422"))).toBe(false);
  });

  it("valor que não é erro não afirma nada", () => {
    expect(envioNaoChegouAoCanal(null)).toBe(false);
    expect(envioNaoChegouAoCanal(undefined)).toBe(false);
    expect(envioNaoChegouAoCanal("ECONNREFUSED")).toBe(false);
    expect(envioNaoChegouAoCanal({ code: 42 })).toBe(false);
  });

  it("não entra em laço com causa circular", () => {
    const a: { code: string; cause?: unknown } = { code: "X" };
    a.cause = a;
    expect(envioNaoChegouAoCanal(a)).toBe(false);
  });
});

describe("esperaParaCanalInalcancavel", () => {
  it("cresce a cada tentativa e para no teto de 5 minutos", () => {
    expect([0, 1, 2, 3, 4, 9].map(esperaParaCanalInalcancavel)).toEqual([30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
  });

  it("valor inválido conta como primeira tentativa", () => {
    expect(esperaParaCanalInalcancavel(Number.NaN)).toBe(30_000);
    expect(esperaParaCanalInalcancavel(-3)).toBe(30_000);
  });
});
