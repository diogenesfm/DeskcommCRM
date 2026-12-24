/**
 * PERMISSÃO POR CANAL E CANAL PRIVADO (migration 9515).
 *
 * Desenho em docs/specs/permissao-por-canal.md. O que este arquivo prova, em
 * Postgres real, com a sessão de cada papel (`set local role authenticated` +
 * `request.jwt.claims`), pela MESMA porta da tela (`fn_definir_acesso_ao_canal`):
 *
 *   1. conexão ABERTA (sem linha, não privada): nada muda — o agent vê a
 *      conversa sem dono, como sempre;
 *   2. RESTRITA: o agent sem convite não vê a conexão, a conversa, a mensagem
 *      nem a nota; manager e viewer veem; o convite por SETOR também vale;
 *   3. PRIVADA: só o convidado vê — nem manager nem viewer; o admin vê, e
 *      `fn_acesso_ao_canal` diz `via_admin` (é esse acesso que vai à auditoria);
 *      quem marcou a conexão como privada entra na lista;
 *   4. RESPONDER: sem `can_reply`, a mensagem de saída é recusada pelo banco;
 *      a mensagem de entrada (que o serviço grava) não é afetada;
 *   5. alterar ou apagar mensagem de conversa vedada é recusado (sem isto,
 *      bastaria o id);
 *   6. só o admin define o acesso; pessoa e setor de outra organização são
 *      recusados;
 *   7. a outra organização continua sem ver nada (o isolamento não mudou).
 */
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  GOV_ADMIN as admin,
  GOV_AGENT_A as agenteA,
  GOV_AGENT_B as agenteB,
  GOV_CONTACT_1 as contato,
  GOV_CONV_UNASSIGNED as conversa,
  GOV_MANAGER as manager,
  GOV_ORG as org,
  GOV_SESSION as canal,
  GOV_VIEWER as viewer,
  seedGov,
} from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

const OUTRA_ORG = "dddddddd-0000-4000-8000-000000009515";
const DE_FORA = "dddddddd-1111-4000-8000-000000009515";
const MENSAGEM = "cccccccc-7777-4000-8000-000000009515";
const NOTA = "cccccccc-8888-4000-8000-000000009515";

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

type Regra = { user_id?: string; sector_id?: string; can_view?: boolean; can_reply?: boolean; can_export?: boolean };
const definir = (privado: boolean, regras: Regra[], quem = admin) =>
  comoPessoa(quem, "select public.fn_definir_acesso_ao_canal($1,$2,$3,$4::jsonb) r", [
    org, canal, privado, JSON.stringify(regras),
  ]);

const vê = async (user: string) => {
  const r = await comoPessoa(
    user,
    `select
       (select count(*) from conversations where id = $1)::int as conversa,
       (select count(*) from channel_sessions where id = $2)::int as canal,
       (select count(*) from messages where id = $3)::int as mensagem,
       (select count(*) from conversation_notes where id = $4)::int as nota`,
    [conversa, canal, MENSAGEM, NOTA],
  );
  return r.rows[0] as { conversa: number; canal: number; mensagem: number; nota: number };
};
const nada = { conversa: 0, canal: 0, mensagem: 0, nota: 0 };
const tudo = { conversa: 1, canal: 1, mensagem: 1, nota: 1 };

const acesso = async (user: string) =>
  (await comoPessoa(user, "select * from public.fn_acesso_ao_canal($1,$2)", [org, canal])).rows[0];

const responder = (user: string, id: string) =>
  comoPessoa(
    user,
    `insert into messages(id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, body, sent_via)
     values ($1, $2, $3, $4, $5, 'text', 'outbound', 'queued', 'resposta', 'user')`,
    [id, org, conversa, canal, contato],
  );

const setor = async (nome: string, membro: string) => {
  const id = (await query("insert into attendant_sectors (organization_id, name) values ($1,$2) returning id", [org, nome])).rows[0].id as string;
  await query("delete from attendant_sector_members where organization_id = $1 and user_id = $2", [org, membro]);
  await query("insert into attendant_sector_members (organization_id, sector_id, user_id) values ($1,$2,$3)", [org, id, membro]);
  return id;
};

beforeAll(async () => {
  seedGov();
  await query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,'permissao-canal-outra','Outra','Outra') on conflict (id) do nothing",
    [OUTRA_ORG],
  );
  await query("insert into auth.users (id, email) values ($1, 'de-fora-9515@invariant.test') on conflict do nothing", [DE_FORA]);
  await query(
    "insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1,$2,'admin',now()) on conflict do nothing",
    [DE_FORA, OUTRA_ORG],
  );
  await query(
    `insert into messages(id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, body, sent_via)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered','oi','external_device')`,
    [MENSAGEM, org, conversa, canal, contato],
  );
  await query(
    "insert into conversation_notes(id, organization_id, conversation_id, created_by_user_id, body) values ($1,$2,$3,$4,'nota') on conflict do nothing",
    [NOTA, org, conversa, admin],
  );
});
afterAll(async () => {
  await pool.end();
});
beforeEach(async () => {
  await query("delete from channel_session_access where organization_id = $1", [org]);
  await query("update channel_sessions set is_private = false where id = $1", [canal]);
  await query("delete from messages where organization_id = $1 and direction = 'outbound' and body = 'resposta'", [org]);
});

describe("conexão aberta (sem regra): nada muda", () => {
  it("o agent vê a conversa sem dono, a mensagem e a nota, como sempre", async () => {
    expect(await vê(agenteA)).toEqual(tudo);
    expect(await acesso(agenteA)).toMatchObject({ estado: "aberta", can_view: true, can_reply: true, via_admin: false });
  });
});

describe("conexão restrita", () => {
  it("⭐ o agent sem convite não vê a conexão, a conversa, a mensagem nem a nota", async () => {
    await definir(false, [{ user_id: agenteB, can_view: true }]);
    expect(await vê(agenteA)).toEqual(nada);
    expect(await acesso(agenteA)).toMatchObject({ estado: "restrita", can_view: false });
  });

  it("o convidado vê; manager e viewer veem sem convite", async () => {
    await definir(false, [{ user_id: agenteB, can_view: true }]);
    expect(await vê(agenteB)).toEqual(tudo);
    expect(await vê(manager)).toEqual(tudo);
    expect(await vê(viewer)).toEqual(tudo);
  });

  it("o convite ao SETOR vale para quem está nele", async () => {
    const recepcao = await setor("Recepção 9515", agenteA);
    await definir(false, [{ sector_id: recepcao, can_view: true }]);
    expect(await vê(agenteA)).toEqual(tudo);
    expect(await vê(agenteB)).toEqual(nada);
  });

  it("exportar só com convite, menos para o admin", async () => {
    await definir(false, [{ user_id: agenteB, can_view: true, can_export: true }]);
    expect(await acesso(manager)).toMatchObject({ can_view: true, can_reply: true, can_export: false });
    expect(await acesso(agenteB)).toMatchObject({ can_view: true, can_reply: false, can_export: true });
    expect(await acesso(admin)).toMatchObject({ can_export: true, via_admin: false });
  });
});

describe("conexão privada", () => {
  it("⭐ só o convidado vê — nem manager nem viewer", async () => {
    await definir(true, [{ user_id: agenteA, can_view: true, can_reply: true }]);
    expect(await vê(agenteA)).toEqual(tudo);
    expect(await vê(agenteB)).toEqual(nada);
    expect(await vê(manager)).toEqual(nada);
    expect(await vê(viewer)).toEqual(nada);
  });

  it("o admin vê; sem convite, o acesso é administrativo (via_admin)", async () => {
    await definir(true, [{ user_id: agenteA, can_view: true }], admin);
    // Quem marcou como privada (o admin) entrou na lista: o acesso dele não é administrativo.
    expect(await acesso(admin)).toMatchObject({ estado: "privada", can_view: true, via_admin: false });
    await query("delete from channel_session_access where organization_id=$1 and user_id=$2", [org, admin]);
    expect(await vê(admin)).toEqual(tudo);
    expect(await acesso(admin)).toMatchObject({ estado: "privada", can_view: true, via_admin: true });
  });
});

describe("contatos", () => {
  const vêContato = async (user: string) =>
    (await comoPessoa(user, "select count(*)::int as n from contacts where id = $1", [contato])).rows[0].n as number;

  it("⭐ o contato que só conversou pela conexão privada some para quem não a vê", async () => {
    // O contato desta conversa também está em outras do mesmo canal no seed; o
    // que importa é que TODAS elas são da conexão vedada.
    await definir(true, [{ user_id: agenteB, can_view: true }]);
    expect(await vêContato(agenteA)).toBe(0);
    expect(await vêContato(manager)).toBe(0);
    expect(await vêContato(agenteB)).toBe(1);
    expect(await vêContato(admin)).toBe(1);
  });

  it("conexão aberta: o contato aparece como sempre", async () => {
    expect(await vêContato(agenteA)).toBe(1);
  });

  it("o contato que TAMBÉM conversou por uma conexão que a pessoa vê continua visível", async () => {
    const outroCanal = "cccccccc-2222-4000-8000-0000000095c1";
    const outraConversa = "cccccccc-4444-4000-8000-0000000095c1";
    await query(
      "insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted) values ($1,$2,'aberta-9515','\\x00'::bytea) on conflict (id) do nothing",
      [outroCanal, org],
    );
    await query(
      "insert into conversations (id, organization_id, contact_id, channel_session_id, status) values ($1,$2,$3,$4,'open') on conflict (id) do nothing",
      [outraConversa, org, contato, outroCanal],
    );
    try {
      await definir(true, [{ user_id: agenteB, can_view: true }]);
      expect(await vêContato(agenteA)).toBe(1);
    } finally {
      await query("delete from conversations where id = $1", [outraConversa]);
    }
  });
});

describe("responder", () => {
  it("⭐ sem can_reply, a mensagem de saída é recusada pelo banco", async () => {
    await definir(false, [{ user_id: agenteA, can_view: true, can_reply: false }]);
    await expect(responder(agenteA, "cccccccc-7777-4000-8000-0000000095a1")).rejects.toThrow(/row-level security/);
  });

  it("com can_reply, sai", async () => {
    await definir(false, [{ user_id: agenteA, can_view: true, can_reply: true }]);
    await expect(responder(agenteA, "cccccccc-7777-4000-8000-0000000095a2")).resolves.toBeTruthy();
  });

  it("na conexão aberta, o agent responde como sempre", async () => {
    await expect(responder(agenteA, "cccccccc-7777-4000-8000-0000000095a3")).resolves.toBeTruthy();
  });
});

describe("alterar e apagar mensagem de conversa vedada", () => {
  it("o update e o delete pelo id não alcançam a linha", async () => {
    await definir(true, [{ user_id: agenteB, can_view: true }]);
    const upd = await comoPessoa(agenteA, "update messages set body = 'trocada' where id = $1", [MENSAGEM]);
    const del = await comoPessoa(agenteA, "delete from messages where id = $1", [MENSAGEM]);
    expect(upd.rowCount).toBe(0);
    expect(del.rowCount).toBe(0);
    expect((await query("select body from messages where id=$1", [MENSAGEM])).rows[0].body).toBe("oi");
  });
});

describe("quem define o acesso", () => {
  it("manager, viewer e agent são recusados", async () => {
    for (const quem of [manager, viewer, agenteA]) {
      await expect(definir(true, [], quem)).rejects.toThrow(/acesso_ao_canal_proibido/);
    }
  });

  it("pessoa e setor de outra organização são recusados", async () => {
    await expect(definir(false, [{ user_id: DE_FORA }])).rejects.toThrow(/acesso_ao_canal_pessoa_de_fora/);
    const setorDeFora = (await query("insert into attendant_sectors (organization_id, name) values ($1,'Fora 9515') returning id", [OUTRA_ORG])).rows[0].id;
    await expect(definir(false, [{ sector_id: setorDeFora }])).rejects.toThrow(/acesso_ao_canal_setor_de_fora/);
  });

  it("a regra sem alvo (ou com os dois) é recusada", async () => {
    await expect(definir(false, [{ can_view: true }])).rejects.toThrow(/acesso_ao_canal_regra_sem_alvo/);
    await expect(definir(false, [{ user_id: agenteA, sector_id: agenteA }])).rejects.toThrow(/acesso_ao_canal_regra_sem_alvo/);
  });

  it("ninguém grava a tabela direto", async () => {
    await expect(
      comoPessoa(admin, "insert into channel_session_access (organization_id, channel_session_id, user_id) values ($1,$2,$3)", [org, canal, agenteA]),
    ).rejects.toThrow(/permission denied|row-level security/);
  });
});

describe("o envio das integrações pela conexão privada (migration 9649)", () => {
  const ligar = (quem: string) =>
    comoPessoa(quem, "update channel_sessions set integracoes_enviam = true where id = $1 and organization_id = $2", [canal, org])
      .then((r) => r.rowCount, () => 0);
  const ligada = async () =>
    (await query("select integracoes_enviam from channel_sessions where id = $1", [canal])).rows[0].integracoes_enviam;

  it("⭐ só o admin da organização liga", async () => {
    await definir(true, [{ user_id: manager, can_view: true, can_reply: true }]);
    for (const quem of [manager, agenteA, viewer, DE_FORA]) expect(await ligar(quem)).toBe(0);
    expect(await ligada()).toBe(false);
    expect(await ligar(admin)).toBe(1);
    expect(await ligada()).toBe(true);
    await query("update channel_sessions set integracoes_enviam = false where id = $1", [canal]);
  });
});

describe("isolamento entre organizações", () => {
  it("⭐ channel_session_access: cada organização lê só as próprias regras (controle positivo dos dois lados)", async () => {
    await definir(false, [{ user_id: agenteA, can_view: true }]);
    // A outra organização com a sua própria conexão e regra.
    const canalDeFora = "dddddddd-2222-4000-8000-000000009515";
    await query(
      "insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted) values ($1,$2,'fora-9515','\\x00'::bytea) on conflict (id) do nothing",
      [canalDeFora, OUTRA_ORG],
    );
    await comoPessoa(DE_FORA, "select public.fn_definir_acesso_ao_canal($1,$2,true,'[]'::jsonb)", [OUTRA_ORG, canalDeFora]);
    const conta = async (quem: string) =>
      (await comoPessoa(quem, "select organization_id::text as org, count(*)::int as n from channel_session_access group by 1 order by 1")).rows as { org: string; n: number }[];
    expect(await conta(admin)).toEqual([{ org, n: 1 }]);
    expect(await conta(DE_FORA)).toEqual([{ org: OUTRA_ORG, n: 1 }]);
    // O agent lê só a linha dele (a tela de cada pessoa sabe o que ela pode).
    expect(await conta(agenteA)).toEqual([{ org, n: 1 }]);
    expect(await conta(agenteB)).toEqual([]);
  });

  it("o admin da outra organização não vê a conexão nem a conversa, aberta ou privada", async () => {
    expect(await vê(DE_FORA)).toEqual(nada);
    await definir(true, []);
    expect(await vê(DE_FORA)).toEqual(nada);
    expect((await comoPessoa(DE_FORA, "select * from public.fn_acesso_ao_canal($1,$2)", [org, canal])).rowCount).toBe(0);
  });
});
