/**
 * Follow-up de anúncios (migration 9520, docs/specs/followup-de-anuncios.md).
 *
 * `situacoes_dos_contatos`, `followup_de_anuncios_config`,
 * `auditorias_de_atendimento` e `sugestoes_de_melhoria`: gestor e admin da
 * própria organização leem; agent não lê; ninguém escreve direto (a escrita é
 * do servidor, nas rotas de `app/api/v1/followup-de-anuncios`, no consumidor da
 * leitura da conversa e no cron da auditoria). A situação só aponta para
 * contato da MESMA organização (chave composta).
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
  seedGov,
} from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

const OUTRA_ORG = "dddddddd-0000-4000-8000-000000009520";
const ADMIN_DE_FORA = "dddddddd-1111-4000-8000-000000009520";
const CONTATO_DE_FORA = "dddddddd-2222-4000-8000-000000009520";
const SESSAO_DE_FORA = "dddddddd-3333-4000-8000-000000009520";
const CONVERSA_DE_FORA = "dddddddd-4444-4000-8000-000000009520";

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
    "insert into organizations(id,slug,legal_name,display_name) values($1,'followup-outra','Outra','Outra') on conflict (id) do nothing",
    [OUTRA_ORG],
  );
  await query("insert into auth.users (id, email) values ($1, 'admin-9520@invariant.test') on conflict do nothing", [ADMIN_DE_FORA]);
  await query(
    "insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1,$2,'admin',now()) on conflict do nothing",
    [ADMIN_DE_FORA, OUTRA_ORG],
  );
  await query(
    "insert into contacts (id, organization_id, display_name) values ($1,$2,'Fora 9520') on conflict do nothing",
    [CONTATO_DE_FORA, OUTRA_ORG],
  );
  // DO + exception, como o seed de gov-helpers: channel_sessions tem unique DEFERRABLE.
  await query(`do $f$ begin
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESSAO_DE_FORA}', '${OUTRA_ORG}', 'followup-9520', '\\x00'::bytea);
  exception when unique_violation then null; end $f$;`);
  await query(
    "insert into conversations (id, organization_id, contact_id, channel_session_id, status) values ($1,$2,$3,$4,'open') on conflict do nothing",
    [CONVERSA_DE_FORA, OUTRA_ORG, CONTATO_DE_FORA, SESSAO_DE_FORA],
  );

  await query(
    "insert into situacoes_dos_contatos (organization_id, contact_id, situacao) values ($1,$2,'orcamento_enviado'),($3,$4,'fechou') on conflict do nothing",
    [org, contato, OUTRA_ORG, CONTATO_DE_FORA],
  );
  await query("insert into followup_de_anuncios_config (organization_id) values ($1),($2) on conflict do nothing", [org, OUTRA_ORG]);
  await query(
    `insert into auditorias_de_atendimento (organization_id, conversation_id, contact_id, semana, nota)
     values ($1,$2,$3,'2026-11-30',7),($4,$5,$6,'2026-11-30',4) on conflict do nothing`,
    [org, conversa, contato, OUTRA_ORG, CONVERSA_DE_FORA, CONTATO_DE_FORA],
  );
  await query(
    "insert into sugestoes_de_melhoria (organization_id, semana, titulo, texto) values ($1,'2026-11-30','A','a'),($2,'2026-11-30','B','b')",
    [org, OUTRA_ORG],
  );
  await query(
    "insert into playbooks_de_venda (organization_id, versao, conteudo) values ($1,1,'Etapas da org'),($2,1,'Etapas da outra') on conflict do nothing",
    [org, OUTRA_ORG],
  );
});

afterAll(async () => {
  for (const t of ["playbooks_de_venda", "sugestoes_de_melhoria", "auditorias_de_atendimento", "followup_de_anuncios_config", "situacoes_dos_contatos"]) {
    await query(`delete from ${t} where organization_id in ($1,$2)`, [org, OUTRA_ORG]);
  }
  await query("delete from conversations where id = $1", [CONVERSA_DE_FORA]);
  await query("delete from channel_sessions where id = $1", [SESSAO_DE_FORA]);
  await query("delete from contacts where id = $1", [CONTATO_DE_FORA]);
  await pool.end();
});

const conta = async (user: string) =>
  (
    await comoPessoa(
      user,
      `select (select count(*) from situacoes_dos_contatos where organization_id in ($1,$2))::int as situacoes,
              (select count(*) from followup_de_anuncios_config where organization_id in ($1,$2))::int as config,
              (select count(*) from auditorias_de_atendimento where organization_id in ($1,$2))::int as auditorias,
              (select count(*) from sugestoes_de_melhoria where organization_id in ($1,$2))::int as sugestoes`,
      [org, OUTRA_ORG],
    )
  ).rows[0] as { situacoes: number; config: number; auditorias: number; sugestoes: number };

describe("follow-up de anúncios (migration 9520): gestor e admin da própria organização leem", () => {
  it("cada admin vê só a própria organização (controle positivo nos dois lados)", async () => {
    const um = { situacoes: 1, config: 1, auditorias: 1, sugestoes: 1 };
    expect(await conta(admin)).toEqual(um);
    expect(await conta(ADMIN_DE_FORA)).toEqual(um);
  });

  it("o gestor lê a própria organização; o agent não lê", async () => {
    expect(await conta(manager)).toEqual({ situacoes: 1, config: 1, auditorias: 1, sugestoes: 1 });
    expect(await conta(agente)).toEqual({ situacoes: 0, config: 0, auditorias: 0, sugestoes: 0 });
  });

  it("ninguém escreve direto, nem o admin", async () => {
    await expect(
      comoPessoa(admin, "update situacoes_dos_contatos set situacao = 'fechou' where organization_id = $1", [org]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      comoPessoa(admin, "update followup_de_anuncios_config set mover_no_funil = true where organization_id = $1", [org]),
    ).rejects.toThrow(/permission denied/);
    await expect(comoPessoa(admin, "delete from auditorias_de_atendimento where organization_id = $1", [org])).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      comoPessoa(admin, "insert into sugestoes_de_melhoria (organization_id, semana, titulo, texto) values ($1,'2026-11-30','x','x')", [org]),
    ).rejects.toThrow(/permission denied/);
  });

  it("a situação só aponta para contato da mesma organização", async () => {
    await expect(
      query("insert into situacoes_dos_contatos (organization_id, contact_id) values ($1,$2)", [org, CONTATO_DE_FORA]),
    ).rejects.toThrow(/foreign key/);
  });

  it("vocabulário e limites fechados", async () => {
    await expect(
      query("update situacoes_dos_contatos set situacao = 'perdido' where organization_id = $1", [org]),
    ).rejects.toThrow(/check/);
    await expect(
      query("update auditorias_de_atendimento set nota = 11 where organization_id = $1", [org]),
    ).rejects.toThrow(/check/);
    await expect(
      query(
        "insert into auditorias_de_atendimento (organization_id, conversation_id, semana, nota) values ($1,$2,'2026-11-30',5)",
        [org, conversa],
      ),
    ).rejects.toThrow(/duplicate key/);
  });
});

describe("playbook de vendas (migration 9634): todo membro da própria organização lê; ninguém escreve direto", () => {
  const playbooks = async (user: string) =>
    (
      await comoPessoa(user, "select conteudo from playbooks_de_venda where organization_id in ($1,$2) order by conteudo", [org, OUTRA_ORG])
    ).rows.map((r) => (r as { conteudo: string }).conteudo);

  it("cada organização lê só o próprio playbook, inclusive o agent (controle positivo nos dois lados)", async () => {
    expect(await playbooks(admin)).toEqual(["Etapas da org"]);
    expect(await playbooks(agente)).toEqual(["Etapas da org"]);
    expect(await playbooks(ADMIN_DE_FORA)).toEqual(["Etapas da outra"]);
  });

  it("nem o admin inclui, altera ou apaga direto; versão salva não muda nem pelo serviço", async () => {
    await expect(
      comoPessoa(admin, "insert into playbooks_de_venda (organization_id, versao, conteudo) values ($1, 2, 'x')", [org]),
    ).rejects.toThrow(/permission denied/);
    await expect(comoPessoa(admin, "update playbooks_de_venda set conteudo = 'x' where organization_id = $1", [org])).rejects.toThrow(
      /permission denied/,
    );
    await expect(comoPessoa(admin, "delete from playbooks_de_venda where organization_id = $1", [org])).rejects.toThrow(
      /permission denied/,
    );
    const servico = await pool.connect();
    try {
      await servico.query("begin");
      await servico.query("set local role service_role");
      await expect(servico.query("update playbooks_de_venda set conteudo = 'x' where organization_id = $1", [org])).rejects.toThrow(
        /versão salva não muda/,
      );
    } finally {
      await servico.query("rollback");
      servico.release();
    }
  });

  it("versão repetida e critérios fora do limite são recusados", async () => {
    await expect(
      query("insert into playbooks_de_venda (organization_id, versao, conteudo) values ($1, 1, 'de novo')", [org]),
    ).rejects.toThrow(/duplicate key/);
    await expect(query("update auditorias_de_atendimento set nota_final = 101 where organization_id = $1", [org])).rejects.toThrow(
      /check/,
    );
    await expect(
      query("update auditorias_de_atendimento set nota_revisada = 50 where organization_id = $1", [org]),
    ).rejects.toThrow(/check/);
    await expect(query("update auditorias_de_atendimento set autor = 'robo' where organization_id = $1", [org])).rejects.toThrow(/check/);
  });
});
