/**
 * Avisos de pendência à equipe (migration 9651, docs/specs/avisos-de-pendencia.md).
 *
 * Só o admin da própria organização lê a configuração e o registro; ninguém
 * escreve direto; e `fn_esperas_abertas` (só do servidor) devolve quem espera
 * resposta, sem quem já foi respondido, sem grupo e sem a própria equipe.
 */
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN as admin, GOV_AGENT_A as agente, GOV_MANAGER as manager, GOV_ORG as org, GOV_SESSION as canal, seedGov } from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

const OUTRA_ORG = "dddddddd-0000-4000-8000-000000009651";
const ADMIN_DE_FORA = "dddddddd-1111-4000-8000-000000009651";
const CANAL_DE_FORA = "dddddddd-2222-4000-8000-000000009651";
const ANA = "eeeeeeee-0000-4000-8000-000000009651";
const BIA = "eeeeeeee-1111-4000-8000-000000009651";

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
  await query("insert into organizations(id,slug,legal_name,display_name) values($1,'pendencias-outra','Outra','Outra') on conflict (id) do nothing", [OUTRA_ORG]);
  await query("insert into auth.users (id, email) values ($1, 'admin-9651@invariant.test') on conflict do nothing", [ADMIN_DE_FORA]);
  await query("insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1,$2,'admin',now()) on conflict do nothing", [ADMIN_DE_FORA, OUTRA_ORG]);
  await query("insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted) values ($1,$2,'s-9651','\\x00'::bytea) on conflict (id) do nothing", [CANAL_DE_FORA, OUTRA_ORG]);
  await query("insert into equipe_avisos (id, organization_id, nome, telefone) values ($1,$2,'Ana','+5562981896511'),($3,$4,'Bia','+5562981896512') on conflict (id) do nothing", [ANA, org, BIA, OUTRA_ORG]);
  for (const [o, m, c] of [[org, ANA, canal], [OUTRA_ORG, BIA, CANAL_DE_FORA]] as const) {
    await query("insert into equipe_conexoes (organization_id, membro_id, channel_session_id) values ($1,$2,$3) on conflict do nothing", [o, m, c]);
    await query("insert into avisos_de_pendencia_config (organization_id, ativo, channel_session_id, ligado_em) values ($1,true,$2,now()) on conflict do nothing", [o, c]);
    await query("insert into avisos_de_pendencia_envios (organization_id, membro_id, tipo, chave) values ($1,$2,'abertura','2026-12-28') on conflict do nothing", [o, m]);
  }
});

afterAll(async () => {
  await query("delete from avisos_de_pendencia_config where organization_id = any($1)", [[org, OUTRA_ORG]]);
  await query("delete from equipe_avisos where id = any($1)", [[ANA, BIA]]);
  await pool.end();
});

describe("avisos de pendência: quem lê e quem escreve", () => {
  for (const tabela of ["equipe_conexoes", "avisos_de_pendencia_config", "avisos_de_pendencia_envios"]) {
    it(`${tabela}: cada admin lê só a própria organização; manager e agent não leem`, async () => {
      const ler = async (u: string) =>
        (await comoPessoa(u, `select organization_id from ${tabela} where organization_id = any($1)`, [[org, OUTRA_ORG]])).rows.map((r) => r.organization_id);
      expect(await ler(admin)).toEqual([org]);
      expect(await ler(ADMIN_DE_FORA)).toEqual([OUTRA_ORG]);
      expect(await ler(manager)).toEqual([]);
      expect(await ler(agente)).toEqual([]);
    });

    it(`${tabela}: ninguém escreve direto, nem o admin`, async () => {
      await expect(comoPessoa(admin, `delete from ${tabela} where organization_id = $1`, [org])).rejects.toThrow(/permission denied/);
      await expect(comoPessoa(admin, `update ${tabela} set organization_id = organization_id`)).rejects.toThrow(/permission denied/);
      await expect(comoPessoa(admin, `insert into ${tabela} (organization_id) values ($1)`, [org])).rejects.toThrow(/permission denied/);
    });
  }

  it("o registro por cliente e a função são só do servidor", async () => {
    await expect(comoPessoa(admin, "select 1 from avisos_de_pendencia_clientes")).rejects.toThrow(/permission denied/);
    await expect(comoPessoa(admin, "select * from fn_esperas_abertas($1, now())", [org])).rejects.toThrow(/permission denied/);
  });

  it("pessoa e conexão precisam ser da mesma organização", async () => {
    await expect(query("insert into equipe_conexoes values ($1,$2,$3)", [org, BIA, canal])).rejects.toThrow(/foreign key/);
    await expect(query("insert into equipe_conexoes values ($1,$2,$3)", [org, ANA, CANAL_DE_FORA])).rejects.toThrow(/foreign key/);
    await expect(query("update avisos_de_pendencia_config set channel_session_id = $2 where organization_id = $1", [org, CANAL_DE_FORA])).rejects.toThrow(/foreign key/);
  });

  it("o mesmo aviso não é registrado duas vezes, e ligado exige a data", async () => {
    await expect(query("insert into avisos_de_pendencia_envios (organization_id, membro_id, tipo, chave) values ($1,$2,'abertura','2026-12-28')", [org, ANA])).rejects.toThrow(/duplicate key/);
    await expect(query("update avisos_de_pendencia_config set ligado_em = null where organization_id = $1", [org])).rejects.toThrow(/check/);
  });
});

describe("fn_esperas_abertas", () => {
  const criadas: string[] = [];

  /** Uma conversa com as mensagens dadas, em minutos atrás. */
  async function conversa(mensagens: { de: "cliente" | "equipe"; ha: number; status?: string; tipo?: string }[], contato: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
    const ct = randomUUID();
    const cv = randomUUID();
    criadas.push(ct);
    const campos = { phone_number: `+55629${Math.floor(10000000 + Math.random() * 89999999)}`, contact_type: "cliente", ...contato };
    const nomes = Object.keys(campos);
    await query(
      `insert into contacts (id, organization_id, name, source, ${nomes.join(",")}) values ($1,$2,'Cliente','whatsapp',${nomes.map((_, i) => `$${i + 3}`).join(",")})`,
      [ct, org, ...Object.values(campos)],
    );
    await query("insert into conversations (id, organization_id, contact_id, channel_session_id, status) values ($1,$2,$3,$4,'open')", [cv, org, ct, canal]);
    for (const m of mensagens) {
      await query(
        `insert into messages (organization_id, conversation_id, contact_id, channel_session_id, direction, type, body, status, sent_via, sent_at)
         values ($1,$2,$3,$4,$5,$6,'oi',$7,$8, now() - make_interval(mins => $9))`,
        [org, cv, ct, canal, m.de === "cliente" ? "inbound" : "outbound", m.tipo ?? "text", m.status ?? (m.de === "cliente" ? "received" : "sent"), m.de === "cliente" ? "user" : "external_device", m.ha],
      );
    }
    await query("update conversations set last_inbound_at = (select max(sent_at) from messages where conversation_id = $1 and direction = 'inbound') where id = $1", [cv]);
    // Por último: a mensagem do cliente reabre a conversa encerrada.
    for (const [coluna, valor] of Object.entries(extra)) await query(`update conversations set ${coluna} = $2 where id = $1`, [cv, valor]);
    return cv;
  }

  const abertas = async () =>
    (await query("select conversation_id, textos, round(extract(epoch from now() - chegou) / 60)::int ha from fn_esperas_abertas($1, now() - interval '1 day')", [org])).rows as {
      conversation_id: string;
      textos: unknown[];
      ha: number;
    }[];
  const achar = async (id: string) => (await abertas()).find((e) => e.conversation_id === id);

  afterAll(async () => {
    await query("delete from messages where contact_id = any($1)", [criadas]);
    await query("delete from conversations where contact_id = any($1)", [criadas]);
    await query("delete from contacts where id = any($1)", [criadas]);
  });

  it("conta desde a primeira mensagem depois da última resposta", async () => {
    const id = await conversa([
      { de: "cliente", ha: 90 },
      { de: "equipe", ha: 60 },
      { de: "cliente", ha: 40 },
      { de: "cliente", ha: 10 },
    ]);
    const e = await achar(id);
    expect(e?.ha).toBe(40);
    expect(e?.textos).toHaveLength(2);
  });

  it("resposta pelo celular encerra; resposta que falhou e reação não encerram nem abrem", async () => {
    expect(await achar(await conversa([{ de: "cliente", ha: 40 }, { de: "equipe", ha: 5 }]))).toBeUndefined();
    expect((await achar(await conversa([{ de: "cliente", ha: 40 }, { de: "equipe", ha: 5, status: "failed" }])))?.ha).toBe(40);
    expect(await achar(await conversa([{ de: "equipe", ha: 30 }, { de: "cliente", ha: 5, tipo: "reaction" }]))).toBeUndefined();
  });

  it("deixa de fora conversa encerrada, adiada, antiga, contato pessoal, parceiro e a própria equipe", async () => {
    const espera = [{ de: "cliente" as const, ha: 40 }];
    const fora = {
      encerrada: await conversa(espera, {}, { status: "closed" }),
      adiada: await conversa(espera, {}, { snooze_until: new Date(Date.now() + 3_600_000).toISOString() }),
      antiga: await conversa([{ de: "cliente", ha: 60 * 30 }]),
      pessoal: await conversa(espera, { is_personal: true }),
      bloqueado: await conversa(espera, { is_blocked: true }),
      equipe: await conversa(espera, { phone_number: "+5562981896511" }),
    };
    const vistas = new Set((await abertas()).map((e) => e.conversation_id));
    expect(Object.entries(fora).filter(([, id]) => vistas.has(id)).map(([caso]) => caso)).toEqual([]);
    expect(await achar(await conversa(espera))).toBeDefined();
  });
});
