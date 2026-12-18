/**
 * Permissões por cargo e por pessoa (migration 9634, docs/specs/permissoes-por-cargo.md).
 *
 * As duas tabelas guardam só as DIFERENÇAS em relação ao padrão de fábrica, que
 * mora em `lib/permissoes/recursos.ts`. Só o admin da própria organização lê;
 * ninguém escreve direto (a escrita é do servidor, em `app/api/v1/permissoes`).
 * `fn_minhas_permissoes` é o que a porta central lê: o cargo de quem chama e as
 * linhas que valem para ele, nunca as de outra pessoa ou de outra organização.
 */
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN as admin,
  GOV_AGENT_A as agente,
  GOV_AGENT_B as outroAgente,
  GOV_MANAGER as manager,
  GOV_ORG as org,
  seedGov,
} from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

const OUTRA_ORG = "dddddddd-0000-4000-8000-000000009629";
const ADMIN_DE_FORA = "dddddddd-1111-4000-8000-000000009629";

async function comoPessoa(user: string, text: string, args: unknown[] = []) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, aal: "aal2" })]);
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

beforeAll(async () => {
  seedGov();
  await query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,'permissoes-outra','Outra','Outra') on conflict (id) do nothing",
    [OUTRA_ORG],
  );
  await query("insert into auth.users (id, email) values ($1, 'admin-9634@invariant.test') on conflict do nothing", [ADMIN_DE_FORA]);
  await query(
    "insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1,$2,'admin',now()) on conflict do nothing",
    [ADMIN_DE_FORA, OUTRA_ORG],
  );
  await query(
    `insert into permissoes_do_cargo (organization_id, recurso, cargo, nivel) values
       ($1,'/app/metrics','manager','nenhum'),
       ($1,'/app/kanban','agent','ver'),
       ($2,'/app/metrics','manager','gerenciar')
     on conflict do nothing`,
    [org, OUTRA_ORG],
  );
  await query(
    `insert into permissoes_da_pessoa (organization_id, user_id, recurso, nivel) values
       ($1,$2,'/app/kanban','gerenciar'),
       ($1,$3,'/app/contacts','nenhum'),
       ($4,$5,'/app/contacts','nenhum')
     on conflict do nothing`,
    [org, agente, outroAgente, OUTRA_ORG, ADMIN_DE_FORA],
  );
});

afterAll(async () => {
  await query("delete from permissoes_da_pessoa where organization_id in ($1,$2)", [org, OUTRA_ORG]);
  await query("delete from permissoes_do_cargo where organization_id in ($1,$2)", [org, OUTRA_ORG]);
  await pool.end();
});

const linhas = async (user: string, tabela: "permissoes_do_cargo" | "permissoes_da_pessoa") =>
  (await comoPessoa(user, `select organization_id from ${tabela} where organization_id in ($1,$2)`, [org, OUTRA_ORG])).rows.map(
    (r) => r.organization_id as string,
  );

describe("permissoes_do_cargo e permissoes_da_pessoa: só o admin da própria organização lê", () => {
  it("admin_le_so_o_seu", async () => {
    expect(new Set(await linhas(admin, "permissoes_do_cargo"))).toEqual(new Set([org]));
    expect(new Set(await linhas(ADMIN_DE_FORA, "permissoes_do_cargo"))).toEqual(new Set([OUTRA_ORG]));
    expect(new Set(await linhas(admin, "permissoes_da_pessoa"))).toEqual(new Set([org]));
  });

  it("manager_e_agent_leem_zero", async () => {
    expect(await linhas(manager, "permissoes_do_cargo")).toEqual([]);
    expect(await linhas(agente, "permissoes_do_cargo")).toEqual([]);
    expect(await linhas(manager, "permissoes_da_pessoa")).toEqual([]);
    expect(await linhas(agente, "permissoes_da_pessoa")).toEqual([]);
  });

  it("escrita_direta_recusada", async () => {
    await expect(
      comoPessoa(admin, "insert into permissoes_do_cargo (organization_id, recurso, cargo, nivel) values ($1,'/app/radar','agent','nenhum')", [org]),
    ).rejects.toThrow(/permission denied/);
    await expect(comoPessoa(admin, "update permissoes_do_cargo set nivel = 'ver' where organization_id = $1", [org])).rejects.toThrow(
      /permission denied/,
    );
    await expect(comoPessoa(admin, "delete from permissoes_da_pessoa where organization_id = $1", [org])).rejects.toThrow(
      /permission denied/,
    );
  });

  it("cargo_admin_recusado_pelo_check", async () => {
    await expect(
      query("insert into permissoes_do_cargo (organization_id, recurso, cargo, nivel) values ($1,'/app/radar','admin','nenhum')", [org]),
    ).rejects.toThrow(/check/);
    await expect(
      query("insert into permissoes_do_cargo (organization_id, recurso, cargo, nivel) values ($1,'/app/radar','agent','tudo')", [org]),
    ).rejects.toThrow(/check/);
  });
});

describe("fn_minhas_permissoes", () => {
  const minhas = async (user: string, o: string) =>
    (await comoPessoa(user, "select public.fn_minhas_permissoes($1) as p", [o])).rows[0].p as {
      cargo: string;
      cargo_padrao: Record<string, string>;
      pessoa: Record<string, string>;
    } | null;

  it("fn_minhas_permissoes_devolve_so_a_pessoa_e_o_cargo_dela", async () => {
    expect(await minhas(agente, org)).toEqual({
      cargo: "agent",
      cargo_padrao: { "/app/kanban": "ver" },
      pessoa: { "/app/kanban": "gerenciar" },
    });
    expect(await minhas(manager, org)).toEqual({ cargo: "manager", cargo_padrao: { "/app/metrics": "nenhum" }, pessoa: {} });
  });

  it("fn_minhas_permissoes_null_para_nao_membro", async () => {
    expect(await minhas(agente, OUTRA_ORG)).toBeNull();
  });

  it("fn_minhas_permissoes_nao_vaza_de_outra_org", async () => {
    expect(await minhas(ADMIN_DE_FORA, OUTRA_ORG)).toEqual({
      cargo: "admin",
      cargo_padrao: {},
      pessoa: { "/app/contacts": "nenhum" },
    });
    expect(await minhas(ADMIN_DE_FORA, org)).toBeNull();
  });
});

describe("fn_pode_adicionar_canal (migration 9635)", () => {
  const pode = async (user: string) =>
    (await comoPessoa(user, "select public.fn_pode_adicionar_canal($1) as pode", [org])).rows[0].pode as boolean;

  it("gerente_adiciona_canal_pela_fabrica", async () => {
    expect(await pode(manager)).toBe(true);
  });

  it("atendente_nunca_adiciona_canal", async () => {
    expect(await pode(agente)).toBe(false);
  });

  it("excecao_tira_adicionar_canal_do_gerente", async () => {
    await query(
      "insert into permissoes_da_pessoa (organization_id, user_id, recurso, nivel) values ($1,$2,'canais.adicionar','nenhum') on conflict do nothing",
      [org, manager],
    );
    try {
      expect(await pode(manager)).toBe(false);
    } finally {
      await query("delete from permissoes_da_pessoa where organization_id=$1 and user_id=$2 and recurso='canais.adicionar'", [org, manager]);
    }
  });

  it("padrao_do_cargo_tira_adicionar_canal_dos_gerentes", async () => {
    await query(
      "insert into permissoes_do_cargo (organization_id, recurso, cargo, nivel) values ($1,'canais.adicionar','manager','nenhum') on conflict do nothing",
      [org],
    );
    try {
      expect(await pode(manager)).toBe(false);
    } finally {
      await query("delete from permissoes_do_cargo where organization_id=$1 and recurso='canais.adicionar'", [org]);
    }
  });

  it("pessoa_de_fora_nao_reserva_conexao_aqui", async () => {
    // Sem cargo na empresa, fn_pode_adicionar_canal não pode virar null e abrir a reserva.
    await expect(
      comoPessoa(ADMIN_DE_FORA, "select public.fn_reserve_channel_connection($1, gen_random_uuid(), repeat('a', 64))", [org]),
    ).rejects.toThrow(/connection_forbidden/);
  });

  it("atendente_nao_reserva_conexao", async () => {
    await expect(
      comoPessoa(agente, "select public.fn_reserve_channel_connection($1, gen_random_uuid(), repeat('a', 64))", [org]),
    ).rejects.toThrow(/connection_forbidden/);
  });

  it("gerente_de_outra_org_nao_adiciona_aqui", async () => {
    expect((await comoPessoa(ADMIN_DE_FORA, "select public.fn_pode_adicionar_canal($1) as pode", [org])).rows[0].pode).toBe(false);
  });
});

describe("troca de aparelho (migration 9635)", () => {
  it("coluna_da_janela_existe", async () => {
    const r = await query(
      "select data_type from information_schema.columns where table_schema='public' and table_name='channel_sessions' and column_name='troca_de_numero_liberada_ate'",
    );
    expect(r.rows[0]?.data_type).toBe("timestamp with time zone");
  });
});
