/**
 * Integração com o Programa de Parceiros (migration 9519,
 * docs/specs/integracao-parceiros.md).
 *
 * `parceiros_whatsapp_pedidos` guarda telefone e texto das mensagens que o
 * Parceiros pede para enviar; `parceiros_eventos` guarda o retrato de cada
 * aviso de etapa de um contato. Só o ADMIN da própria organização lê, e ninguém
 * escreve direto: a escrita é do servidor (a rota
 * `app/api/v1/integrations/parceiros/whatsapp` e o handler de eventos).
 */
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN as admin,
  GOV_AGENT_A as agente,
  GOV_CONTACT_1 as contato,
  GOV_MANAGER as manager,
  GOV_ORG as org,
  seedGov,
} from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

const OUTRA_ORG = "dddddddd-0000-4000-8000-000000009519";
const ADMIN_DE_FORA = "dddddddd-1111-4000-8000-000000009519";
const CONTATO_DE_FORA = "dddddddd-2222-4000-8000-000000009519";
const PEDIDO_DA_ORG = "eeeeeeee-0000-4000-8000-000000009519";
const PEDIDO_DA_OUTRA = "eeeeeeee-1111-4000-8000-000000009519";
const EVENTO_DA_ORG = "eeeeeeee-2222-4000-8000-000000009519";
const EVENTO_DA_OUTRA = "eeeeeeee-3333-4000-8000-000000009519";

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

const TABELAS = [
  { tabela: "parceiros_whatsapp_pedidos", daOrg: PEDIDO_DA_ORG, daOutra: PEDIDO_DA_OUTRA },
  { tabela: "parceiros_eventos", daOrg: EVENTO_DA_ORG, daOutra: EVENTO_DA_OUTRA },
] as const;

const lidas = async (user: string, tabela: string, ids: readonly string[]) =>
  (await comoPessoa(user, `select id from ${tabela} where id = any($1::uuid[]) order by id`, [ids])).rows.map(
    (x) => x.id as string,
  );

beforeAll(async () => {
  seedGov();
  await query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,'parceiros-outra','Outra','Outra') on conflict (id) do nothing",
    [OUTRA_ORG],
  );
  await query("insert into auth.users (id, email) values ($1, 'admin-9519@invariant.test') on conflict do nothing", [ADMIN_DE_FORA]);
  await query(
    "insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1,$2,'admin',now()) on conflict do nothing",
    [ADMIN_DE_FORA, OUTRA_ORG],
  );
  await query(
    `insert into parceiros_whatsapp_pedidos (id, organization_id, pedido_id, telefone, texto, origem)
     values ($1,$2,gen_random_uuid(),'62981890001','Oi','lembrete_voucher'),
            ($3,$4,gen_random_uuid(),'62981890002','Oi','lembrete_voucher')
     on conflict (id) do nothing`,
    [PEDIDO_DA_ORG, org, PEDIDO_DA_OUTRA, OUTRA_ORG],
  );
  await query(
    `insert into parceiros_eventos (id, organization_id, contact_id, tipo, corpo)
     values ($1,$2,$3,'contato','{}'::jsonb),
            ($4,$5,$6,'contato','{}'::jsonb)
     on conflict (id) do nothing`,
    [EVENTO_DA_ORG, org, contato, EVENTO_DA_OUTRA, OUTRA_ORG, CONTATO_DE_FORA],
  );
});

afterAll(async () => {
  await query("delete from parceiros_whatsapp_pedidos where id in ($1,$2)", [PEDIDO_DA_ORG, PEDIDO_DA_OUTRA]);
  await query("delete from parceiros_eventos where id in ($1,$2)", [EVENTO_DA_ORG, EVENTO_DA_OUTRA]);
  await pool.end();
});

describe.each(TABELAS)("$tabela: só o admin da própria organização lê", ({ tabela, daOrg, daOutra }) => {
  it("cada admin vê a própria linha e não a do vizinho (controle positivo nos dois lados)", async () => {
    expect(await lidas(admin, tabela, [daOrg, daOutra])).toEqual([daOrg]);
    expect(await lidas(ADMIN_DE_FORA, tabela, [daOrg, daOutra])).toEqual([daOutra]);
  });

  it("manager e agent da mesma organização não leem", async () => {
    expect(await lidas(manager, tabela, [daOrg, daOutra])).toEqual([]);
    expect(await lidas(agente, tabela, [daOrg, daOutra])).toEqual([]);
  });

  it("ninguém escreve direto, nem o admin", async () => {
    await expect(comoPessoa(admin, `update ${tabela} set tentativas = 9 where id = $1`, [daOrg])).rejects.toThrow(
      /permission denied/,
    );
    await expect(comoPessoa(admin, `delete from ${tabela} where id = $1`, [daOrg])).rejects.toThrow(/permission denied/);
  });
});

describe("escrita direta de pedido e evento é recusada", () => {
  it("admin não insere pedido nem evento", async () => {
    await expect(
      comoPessoa(
        admin,
        "insert into parceiros_whatsapp_pedidos (organization_id, pedido_id, telefone, texto, origem) values ($1,gen_random_uuid(),'62981890009','X','lembrete_voucher')",
        [org],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      comoPessoa(admin, "insert into parceiros_eventos (organization_id, contact_id, tipo, corpo) values ($1,$2,'agendou','{}'::jsonb)", [
        org,
        contato,
      ]),
    ).rejects.toThrow(/permission denied/);
  });
});
