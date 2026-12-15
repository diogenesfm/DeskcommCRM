import { describe, expect, it } from "vitest";

import { quemSilenciouAConversa } from "@/lib/notifications/silencio-da-conversa";

function leitor(linhas: unknown[] | Error) {
  const q = {
    select: () => q,
    eq: () => q,
    not: () => q,
    then: (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) =>
      linhas instanceof Error
        ? Promise.reject(linhas).then(ok, falha)
        : Promise.resolve({ data: linhas, error: null }).then(ok, falha),
  };
  return { from: () => q };
}

const AGORA = new Date("2026-12-15T12:00:00Z");

describe("quem silenciou a conversa", () => {
  it("sempre e prazo no futuro contam; prazo vencido não", async () => {
    const db = leitor([
      { user_id: "sempre", silenciada_ate: "infinity" },
      { user_id: "ainda", silenciada_ate: "2026-12-15T20:00:00Z" },
      { user_id: "venceu", silenciada_ate: "2026-12-15T11:00:00Z" },
    ]);
    expect(await quemSilenciouAConversa(db, "org", "c1", AGORA)).toEqual(["sempre", "ainda"]);
  });

  it("falha de leitura não cala ninguém", async () => {
    expect(await quemSilenciouAConversa(leitor(new Error("fora")), "org", "c1", AGORA)).toEqual([]);
  });
});
