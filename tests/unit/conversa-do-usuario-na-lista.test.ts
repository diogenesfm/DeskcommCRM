import { describe, expect, it } from "vitest";

import { anexarCamposDaPessoa, idsDasFavoritas } from "@/lib/inbox/conversa-do-usuario-na-lista";

/** Leitor falso: grava os filtros e devolve as linhas dadas. */
function leitor(linhas: unknown[] | Error) {
  const filtros: Array<[string, string, unknown]> = [];
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => (filtros.push(["eq", c, v]), q),
    in: (c: string, v: unknown) => (filtros.push(["in", c, v]), q),
    not: (c: string, _op: string, v: unknown) => (filtros.push(["not", c, v]), q),
    then: (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) =>
      linhas instanceof Error ? Promise.reject(linhas).then(ok, falha) : Promise.resolve({ data: linhas, error: null }).then(ok, falha),
  };
  return { db: { from: () => q }, filtros };
}

describe("conversa_do_usuario na lista (menu do botão direito)", () => {
  it("favoritas: filtra pela pessoa e pela organização", async () => {
    const { db, filtros } = leitor([{ conversation_id: "c1" }, { conversation_id: "c2" }]);
    expect(await idsDasFavoritas(db, "org", "u1")).toEqual(["c1", "c2"]);
    expect(filtros).toContainEqual(["eq", "user_id", "u1"]);
    expect(filtros).toContainEqual(["eq", "organization_id", "org"]);
    expect(filtros).toContainEqual(["not", "favorita_em", null]);
  });

  it("token sem pessoa não tem favoritas", async () => {
    const { db } = leitor([{ conversation_id: "c1" }]);
    expect(await idsDasFavoritas(db, "org", null)).toEqual([]);
  });

  it("anexa silêncio e favorita só onde há linha", async () => {
    const { db } = leitor([{ conversation_id: "c2", silenciada_ate: "infinity", favorita_em: "2026-12-15T00:00:00Z" }]);
    const r = await anexarCamposDaPessoa(db, "org", "u1", [{ id: "c1" }, { id: "c2" }]);
    expect(r).toEqual([
      { id: "c1", silenciada_ate: null, favorita: false },
      { id: "c2", silenciada_ate: "infinity", favorita: true },
    ]);
  });

  it("leitura que falha não afirma nada", async () => {
    const { db } = leitor(new Error("fora"));
    expect(await anexarCamposDaPessoa(db, "org", "u1", [{ id: "c1" }])).toEqual([
      { id: "c1", silenciada_ate: null, favorita: false },
    ]);
  });
});
