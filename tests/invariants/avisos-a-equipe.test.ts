/**
 * Avisos à equipe (migration 9517, docs/specs/avisos-e-relatorios-da-equipe.md).
 *
 * `equipe_avisos` guarda nome e telefone de funcionários: só o ADMIN da própria
 * organização lê, e ninguém escreve direto (a escrita é do servidor, nas rotas
 * `app/api/v1/equipe-avisos`, depois de conferir o papel). E o anexo de uma
 * mensagem agendada só pode apontar para a pasta de avisos da própria empresa.
 */
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN as admin,
  GOV_AGENT_A as agente,
  GOV_CONTACT_1 as contato,
  GOV_CONV_UNASSIGNED as conversa,
  GOV_MANAGER as manager,
  GOV_ORG as org,
  GOV_SESSION as canal,
  seedGov,
} from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

const OUTRA_ORG = "dddddddd-0000-4000-8000-000000009517";
const ADMIN_DE_FORA = "dddddddd-1111-4000-8000-000000009517";
const DA_ORG = "eeeeeeee-0000-4000-8000-000000009517";
const DA_OUTRA = "eeeeeeee-1111-4000-8000-000000009517";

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

const quantos = async (user: string) =>
  (await comoPessoa(user, "select count(*)::int n from equipe_avisos where id in ($1,$2)", [DA_ORG, DA_OUTRA])).rows[0].n as number;

beforeAll(async () => {
  seedGov();
  await query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,'avisos-equipe-outra','Outra','Outra') on conflict (id) do nothing",
    [OUTRA_ORG],
  );
  await query("insert into auth.users (id, email) values ($1, 'admin-9517@invariant.test') on conflict do nothing", [ADMIN_DE_FORA]);
  await query(
    "insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1,$2,'admin',now()) on conflict do nothing",
    [ADMIN_DE_FORA, OUTRA_ORG],
  );
  await query(
    "insert into equipe_avisos (id, organization_id, nome, telefone, apelido) values ($1,$2,'Ana','+5562981890001','ana') on conflict (id) do nothing",
    [DA_ORG, org],
  );
  await query(
    "insert into equipe_avisos (id, organization_id, nome, telefone) values ($1,$2,'Bia','+5562981890002') on conflict (id) do nothing",
    [DA_OUTRA, OUTRA_ORG],
  );
});

afterAll(async () => {
  await query("delete from relatorios_da_equipe_config where organization_id in ($1,$2)", [org, OUTRA_ORG]);
  await query("delete from equipe_avisos where id in ($1,$2)", [DA_ORG, DA_OUTRA]);
  await query("delete from mensagens_agendadas where organization_id = $1 and lote_id is not null", [org]);
  await pool.end();
});

describe("equipe_avisos: só o admin da própria organização lê", () => {
  it("cada admin vê a própria linha e não a do vizinho", async () => {
    expect(await quantos(admin)).toBe(1);
    expect(await quantos(ADMIN_DE_FORA)).toBe(1);
    const r = await comoPessoa(admin, "select id from equipe_avisos where id in ($1,$2)", [DA_ORG, DA_OUTRA]);
    expect(r.rows.map((x) => x.id)).toEqual([DA_ORG]);
  });

  it("manager e agent da mesma organização não leem", async () => {
    expect(await quantos(manager)).toBe(0);
    expect(await quantos(agente)).toBe(0);
  });

  it("ninguém escreve direto, nem o admin", async () => {
    await expect(
      comoPessoa(admin, "insert into equipe_avisos (organization_id, nome, telefone) values ($1,'X','+5562981890009')", [org]),
    ).rejects.toThrow(/permission denied/);
    await expect(comoPessoa(admin, "update equipe_avisos set nome = 'Y' where id = $1", [DA_ORG])).rejects.toThrow(/permission denied/);
    await expect(comoPessoa(admin, "delete from equipe_avisos where id = $1", [DA_ORG])).rejects.toThrow(/permission denied/);
  });

  it("telefone em E.164 e um por organização entre os não arquivados", async () => {
    await expect(
      query("insert into equipe_avisos (organization_id, nome, telefone) values ($1,'Z','62981890001')", [org]),
    ).rejects.toThrow(/check/);
    await expect(
      query("insert into equipe_avisos (organization_id, nome, telefone) values ($1,'Z','+5562981890001')", [org]),
    ).rejects.toThrow(/equipe_avisos_telefone_unico/);
  });
});

describe("mensagens_agendadas: anexo só da pasta de avisos da empresa", () => {
  const inserir = (midia: string | null, tipo: string | null, body = "") =>
    query(
      `insert into mensagens_agendadas (organization_id, conversation_id, contact_id, channel_session_id, body, scheduled_at, midia_path, midia_tipo, lote_id)
       values ($1,$2,$3,$4,$5, now() + interval '1 day', $6, $7, gen_random_uuid())`,
      [org, conversa, contato, canal, body, midia, tipo],
    );

  it("aceita só anexo, sem texto", async () => {
    await expect(inserir(`${org}/avisos/a.jpg`, "image")).resolves.toBeTruthy();
  });

  it("recusa mensagem sem texto e sem anexo", async () => {
    await expect(inserir(null, null)).rejects.toThrow(/mensagens_agendadas_conteudo_check/);
  });

  it("recusa anexo de outra empresa ou fora da pasta de avisos", async () => {
    await expect(inserir(`${OUTRA_ORG}/avisos/a.jpg`, "image")).rejects.toThrow(/mensagens_agendadas_midia_check/);
    await expect(inserir(`${org}/outra/a.jpg`, "image")).rejects.toThrow(/mensagens_agendadas_midia_check/);
    await expect(inserir(`${org}/avisos/a.exe`, "programa")).rejects.toThrow(/mensagens_agendadas_midia_check/);
  });
});

describe("relatórios do dia (migration 9518): só o admin da própria organização lê", () => {
  beforeAll(async () => {
    await query("insert into relatorios_da_equipe (organization_id, membro_id, data, c) values ($1,$2,'2026-12-01','{\"prospects\":30}') on conflict do nothing", [org, DA_ORG]);
    await query("insert into relatorios_da_equipe (organization_id, membro_id, data, ausente) values ($1,$2,'2026-12-01',true) on conflict do nothing", [OUTRA_ORG, DA_OUTRA]);
    await query("insert into relatorios_da_equipe_config (organization_id, ativo) values ($1,true),($2,true) on conflict do nothing", [org, OUTRA_ORG]);
  });

  const conta = async (user: string) =>
    (
      await comoPessoa(
        user,
        `select (select count(*) from relatorios_da_equipe where membro_id in ($1,$2))::int as relatorios,
                (select count(*) from relatorios_da_equipe_config where organization_id in ($3,$4))::int as config`,
        [DA_ORG, DA_OUTRA, org, OUTRA_ORG],
      )
    ).rows[0] as { relatorios: number; config: number };

  it("cada admin vê só a própria organização", async () => {
    expect(await conta(admin)).toEqual({ relatorios: 1, config: 1 });
    expect(await conta(ADMIN_DE_FORA)).toEqual({ relatorios: 1, config: 1 });
  });

  it("manager e agent não leem", async () => {
    expect(await conta(manager)).toEqual({ relatorios: 0, config: 0 });
    expect(await conta(agente)).toEqual({ relatorios: 0, config: 0 });
  });

  it("ninguém escreve direto", async () => {
    await expect(comoPessoa(admin, "update relatorios_da_equipe set obs = 'x' where membro_id = $1", [DA_ORG])).rejects.toThrow(/permission denied/);
    await expect(comoPessoa(admin, "update relatorios_da_equipe_config set ativo = false where organization_id = $1", [org])).rejects.toThrow(/permission denied/);
  });

  it("relatório só de pessoa da MESMA organização e um por pessoa e dia", async () => {
    await expect(
      query("insert into relatorios_da_equipe (organization_id, membro_id, data) values ($1,$2,'2026-12-02')", [org, DA_OUTRA]),
    ).rejects.toThrow(/foreign key/);
    await expect(
      query("insert into relatorios_da_equipe (organization_id, membro_id, data) values ($1,$2,'2026-12-01')", [org, DA_ORG]),
    ).rejects.toThrow(/duplicate key/);
  });
});

