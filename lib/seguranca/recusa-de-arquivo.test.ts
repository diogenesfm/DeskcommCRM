import { beforeEach, describe, expect, it, vi } from "vitest";

const ambiente = vi.hoisted(() => ({ CLAMAV_URL: "" }));
vi.mock("@/lib/env", () => ({ env: ambiente }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { recusaDoAntivirus } from "./recusa-de-arquivo";

const opcoes = { requestId: "req-1", origem: "teste" };

beforeEach(() => {
  ambiente.CLAMAV_URL = "";
});

describe("recusaDoAntivirus (a régua das rotas de upload)", () => {
  it("arquivo limpo: segue (null)", async () => {
    expect(await recusaDoAntivirus(Buffer.from("%PDF-1.7"), { ...opcoes, nome: "contrato.pdf" })).toBeNull();
  });

  it("⭐ programa executável: 422 arquivo_bloqueado, com o motivo", async () => {
    const r = await recusaDoAntivirus(Buffer.from("MZ"), { ...opcoes, nome: "boleto.pdf" });
    expect(r?.status).toBe(422);
    const corpo = await r!.json();
    expect(JSON.stringify(corpo)).toContain("arquivo_bloqueado");
    expect(JSON.stringify(corpo)).toContain("Windows");
  });

  it("⭐ antivírus configurado e fora do ar: 503, e o arquivo não é gravado (falha fechada)", async () => {
    ambiente.CLAMAV_URL = "tcp://127.0.0.1:1";
    const r = await recusaDoAntivirus(Buffer.from("%PDF-1.7"), opcoes);
    expect(r?.status).toBe(503);
    expect(r?.headers.get("Retry-After")).toBe("30");
    expect(JSON.stringify(await r!.json())).toContain("antivirus_indisponivel");
  });
});
