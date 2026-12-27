/**
 * Renovações (migration 9653, docs/specs/renovacoes.md): ninguém lê nem escreve
 * pela API do banco, e anonimizar o contato tira a pessoa da venda, ligada ou não.
 */
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN as admin, GOV_ORG as org, seedGov } from "./gov-helpers";

const pool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`, max: 3 });
const contato = randomUUID();
const FONE = "+5562981899653";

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
const venda = (chave: string, contact: string | null, telefone: string | null, vence = "2027-01-01") =>
  pool.query(
    "insert into renovacoes (organization_id, contact_id, nome, telefone, produto, comprado_em, vence_em, observacao, chave_importacao) values ($1,$2,'Ana',$3,'Antivírus','2026-01-01',$4,'nota',$5)",
    [org, contact, telefone, vence, chave],
  );

beforeAll(async () => {
  seedGov();
  await pool.query("insert into contacts (id, organization_id, name, phone_number) values ($1,$2,'Ana',$3)", [contato, org, FONE]);
  await venda("k1", contato, FONE);
  await venda("k2", null, FONE);
  await venda("k3", null, "+5562981890000");
  // A mesma pessoa sem o nono dígito, e pelo telefone extra da ficha (9656).
  await venda("k5", null, "+556281899653");
  await pool.query("insert into contact_phones (organization_id, contact_id, phone_number) values ($1,$2,'+5562981897777')", [org, contato]);
  await venda("k6", null, "+556281897777");
});
afterAll(async () => {
  await pool.query("delete from renovacoes where organization_id = $1", [org]);
  await pool.end();
});

describe("renovações", () => {
  it("nem o admin lê ou escreve direto", async () => {
    expect((await comoAdmin("select id from organizations")).rowCount).toBeGreaterThan(0);
    for (const sql of ["select 1 from renovacoes", "delete from renovacoes", "update renovacoes set nome = 'x'"]) {
      await expect(comoAdmin(sql)).rejects.toThrow(/permission denied/);
    }
  });

  it("a mesma venda não entra duas vezes e o vencimento não antecede a compra", async () => {
    await expect(venda("k1", null, null)).rejects.toThrow(/duplicate key/);
    await expect(venda("k4", null, null, "2025-01-01")).rejects.toThrow(/check constraint/);
  });

  it("anonimizar o contato redige a venda dele, ligada ou só com o telefone em qualquer grafia, e mais nenhuma", async () => {
    await pool.query("update contacts set is_anonymized = true, anonymized_at = now(), name = null, phone_number = null where id = $1", [contato]);
    const { rows } = await pool.query("select nome, telefone, observacao, situacao, produto, chave_importacao from renovacoes where organization_id = $1 order by nome desc", [org]);
    expect(rows.filter((r) => r.nome === "Ana").map((r) => r.telefone)).toEqual(["+5562981890000"]);
    const redigidas = rows.filter((r) => r.nome === "[redigido]");
    expect(redigidas).toHaveLength(4);
    for (const r of redigidas) {
      expect(r).toMatchObject({ telefone: null, observacao: null, situacao: "nao_renovou", produto: "Antivírus" });
      expect(r.chave_importacao).toMatch(/^redigida-/);
    }
  });
});
