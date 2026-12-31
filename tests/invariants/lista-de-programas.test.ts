/**
 * Lista de programas (migration 9657, docs/specs/lista-de-programas.md): ninguém lê nem escreve pela API do banco, a
 * solicitação aberta é uma só por programa, e anonimizar o contato apaga o que ele contou.
 */
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN as admin, GOV_ORG as org, seedGov } from "./gov-helpers";

const pool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`, max: 3 });
const [ana, bia] = [randomUUID(), randomUUID()];
let solicitacao = "";

async function comoAdmin(text: string) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: admin, aal: "aal2" })]);
    return await c.query(text);
  } finally {
    await c.query("rollback");
    c.release();
  }
}
const abrir = () => pool.query("insert into programa_solicitacoes (organization_id, programa, chave) values ($1,'Revit','revit') returning id", [org]);

beforeAll(async () => {
  seedGov();
  await pool.query("insert into contacts (id, organization_id, name) values ($1,$3,'Ana'), ($2,$3,'Bia')", [ana, bia, org]);
  solicitacao = (await abrir()).rows[0].id;
  for (const c of [ana, bia]) {
    await pool.query("insert into programa_pedidos (organization_id, solicitacao_id, contact_id, versao, uso, responder_ate) values ($1,$2,$3,'2027','projeto da casa','2027-01-01')", [org, solicitacao, c]);
  }
});
afterAll(async () => {
  await pool.query("delete from programa_solicitacoes where organization_id = $1", [org]);
  await pool.query("delete from programas where organization_id = $1", [org]);
  await pool.end();
});

describe("lista de programas", () => {
  it("nem o admin lê ou escreve direto", async () => {
    expect((await comoAdmin("select id from organizations")).rowCount).toBeGreaterThan(0);
    for (const tabela of ["programas", "programa_solicitacoes", "programa_pedidos", "programas_config"]) {
      for (const sql of [`select 1 from ${tabela}`, `delete from ${tabela}`]) await expect(comoAdmin(sql)).rejects.toThrow(/permission denied/);
    }
  });

  it("uma solicitação aberta por programa; respondida, a próxima abre outra", async () => {
    await expect(abrir()).rejects.toThrow(/duplicate key/);
    await pool.query("update programa_solicitacoes set situacao = 'nao_conseguimos' where id = $1", [solicitacao]);
    expect((await abrir()).rowCount).toBe(1);
  });

  it("o site só aceita endereço da web", async () => {
    await expect(pool.query("insert into programas (organization_id, nome, chave, site) values ($1,'X','x','javascript:alert(1)')", [org])).rejects.toThrow(/check constraint/);
  });

  it("anonimizar apaga o que a pessoa contou, só dela", async () => {
    await pool.query("update contacts set is_anonymized = true, anonymized_at = now(), name = null where id = $1", [ana]);
    const { rows } = await pool.query("select contact_id, uso, versao from programa_pedidos where solicitacao_id = $1", [solicitacao]);
    expect(rows.find((r) => r.contact_id === ana)).toMatchObject({ uso: null, versao: "2027" });
    expect(rows.find((r) => r.contact_id === bia)).toMatchObject({ uso: "projeto da casa" });
  });
});
