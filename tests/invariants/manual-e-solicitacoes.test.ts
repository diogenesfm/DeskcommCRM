/**
 * Manual do sistema e solicitações de desenvolvimento (migration 9642,
 * docs/specs/manual-e-solicitacoes.md).
 *
 * As solicitações são da organização: membro lê só as próprias e ninguém escreve
 * direto. O manual é da instalação e só o servidor alcança. Os handlers rodam
 * aqui contra o banco de verdade, com o filtro de organização conferido nos dois
 * sentidos.
 */
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN as admin, GOV_AGENT_A as agente, GOV_ORG as org, seedGov } from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

const OUTRA_ORG = "dddddddd-0000-4000-8000-000000009642";
const ADMIN_DE_FORA = "dddddddd-1111-4000-8000-000000009642";

async function comoPapel(papel: "authenticated" | "service_role", user: string | null, text: string, args: unknown[] = []) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${papel}`);
    if (user) await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, aal: "aal2" })]);
    const r = await c.query(text, args);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

const titulos = async (user: string) =>
  (await comoPapel("authenticated", user, "select titulo from solicitacoes_de_desenvolvimento where titulo like 'inv9642%' order by 1"))
    .rows.map((r) => r.titulo as string);

const buscar = async (texto: string) =>
  (await comoPapel("service_role", null, "select pagina, secao from fn_buscar_no_manual($1, 5)", [texto])).rows as {
    pagina: string;
    secao: string;
  }[];

beforeAll(async () => {
  seedGov();
  await query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,'solicitacoes-outra','Outra','Outra') on conflict (id) do nothing",
    [OUTRA_ORG],
  );
  await query("insert into auth.users (id, email) values ($1, 'admin-9642@invariant.test') on conflict do nothing", [ADMIN_DE_FORA]);
  await query(
    "insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1,$2,'admin',now()) on conflict do nothing",
    [ADMIN_DE_FORA, OUTRA_ORG],
  );
  for (const [o, t] of [[org, "inv9642 da casa"], [OUTRA_ORG, "inv9642 de fora"]]) {
    await comoPapel(
      "service_role",
      null,
      "insert into solicitacoes_de_desenvolvimento (organization_id, tipo, titulo, descricao) values ($1,'recurso',$2,'uma descrição de teste')",
      [o, t],
    );
  }
  for (const [i, pagina, secao, texto] of [
    [0, "inv9642 Agenda", "Remarcar", "Como remarcar uma consulta e avisar o paciente."],
    [1, "inv9642 Espera", "Entrar na fila", "Lista de espera: avisa quando abrir um horário na agenda."],
  ] as const) {
    await comoPapel(
      "service_role",
      null,
      "insert into manual_do_sistema (arquivo, pagina, ordem_pagina, secao, ordem_secao, texto, versao) values ('inv9642',$1,$2,$3,0,$4,'v0')",
      [pagina, i, secao, texto],
    );
  }
});

afterAll(async () => {
  await query("delete from manual_do_sistema where arquivo = 'inv9642'");
  await query("delete from solicitacoes_de_desenvolvimento where titulo like 'inv9642%'");
  await query("delete from organizations where id = $1", [OUTRA_ORG]);
  await pool.end();
});

describe("solicitações de desenvolvimento", () => {
  it("cada organização lê só as próprias, inclusive o atendente", async () => {
    expect(await titulos(admin)).toEqual(["inv9642 da casa"]);
    expect(await titulos(agente)).toEqual(["inv9642 da casa"]);
    expect(await titulos(ADMIN_DE_FORA)).toEqual(["inv9642 de fora"]);
  });

  it("ninguém escreve direto, nem o admin", async () => {
    await expect(
      comoPapel(
        "authenticated",
        admin,
        "insert into solicitacoes_de_desenvolvimento (organization_id, tipo, titulo, descricao) values ($1,'erro','inv9642 direta','uma descrição de teste')",
        [org],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      comoPapel("authenticated", admin, "update solicitacoes_de_desenvolvimento set situacao = 'publicada'"),
    ).rejects.toThrow(/permission denied/);
    await expect(comoPapel("authenticated", admin, "delete from solicitacoes_de_desenvolvimento")).rejects.toThrow(/permission denied/);
  });

  it("o número é único na instalação e nasce como nova", async () => {
    const r = await query("select numero, situacao from solicitacoes_de_desenvolvimento where titulo like 'inv9642%'");
    expect(new Set(r.rows.map((x) => x.numero)).size).toBe(2);
    expect(r.rows.every((x) => x.situacao === "nova")).toBe(true);
  });
});

describe("manual do sistema", () => {
  it("a sessão de uma pessoa não lê a tabela nem a função; só o servidor", async () => {
    await expect(comoPapel("authenticated", admin, "select 1 from manual_do_sistema")).rejects.toThrow(/permission denied/);
    await expect(comoPapel("authenticated", admin, "select * from fn_buscar_no_manual('agenda', 5)")).rejects.toThrow(/permission denied/);
  });

  it("acha pela raiz da palavra e põe primeiro quem tem mais palavras da pergunta", async () => {
    expect((await buscar("remarcando consultas"))[0]).toEqual({ pagina: "inv9642 Agenda", secao: "Remarcar" });
    const r = await buscar("lista de espera da agenda");
    expect(r[0]?.pagina).toBe("inv9642 Espera");
    expect(r.map((x) => x.pagina)).toContain("inv9642 Agenda");
  });

  it("busca vazia, só de pontuação ou sem achado devolve nada, sem erro", async () => {
    for (const t of ["", "de para", "' | & ! (", "xyzwq"]) expect(await buscar(t)).toEqual([]);
  });
});
