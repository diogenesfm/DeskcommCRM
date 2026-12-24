/**
 * Conversas diárias (migration 9648, docs/specs/conversas-diarias.md), contra o
 * banco de verdade: quem é lead novo, quem trocou de número, quem fica fora da
 * conta, a borda do dia no fuso, e uma organização não alcança a outra.
 */
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A as agente, GOV_MANAGER as gerente, seedGov, GOV_ORG } from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const ORG = "dddddddd-0000-4000-8000-000000009648";
const DIA = ["2026-12-22T00:00:00-03:00", "2026-12-23T00:00:00-03:00"] as const;
const P = randomUUID();
const P_RECONECTADA = randomUUID();
const F = randomUUID();

async function como(papel: "authenticated" | "service_role", user: string | null, text: string, args: unknown[] = []) {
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

async function canal(id: string, nome: string, fone: string, org = ORG) {
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, display_name, phone_number, status, engine, webhook_secret_encrypted)
     values ($1,$2,$3,$4,$5,'WORKING','NOWEB','\\x00'::bytea)`,
    [id, org, `inv9648-${id}`, nome, fone],
  );
}

async function contato(fone: string | null, tipo = "cliente") {
  const id = randomUUID();
  await pool.query("insert into contacts (id, organization_id, phone_number, contact_type) values ($1,$2,$3,$4)", [id, ORG, fone, tipo]);
  return id;
}

async function conversa(contactId: string, sessao: string, grupo = false) {
  const id = randomUUID();
  await pool.query(
    "insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group, channel) values ($1,$2,$3,$4,'open',$5,'whatsapp')",
    [id, ORG, contactId, sessao, grupo],
  );
  return { id, contactId, sessao };
}

async function msg(
  c: { id: string; contactId: string; sessao: string },
  em: string,
  de: "cliente" | "nos" | "automacao",
  extra: { type?: string; status?: string } = {},
) {
  await pool.query(
    `insert into messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, body, sent_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,'x',$9)`,
    [
      ORG, c.id, c.sessao, c.contactId, extra.type ?? "text", de === "cliente" ? "inbound" : "outbound",
      extra.status ?? (de === "cliente" ? "delivered" : "sent"),
      de === "cliente" ? "external_device" : de === "nos" ? "crm" : "automation", em,
    ],
  );
}

const base = async () =>
  new Map(
    (await como("service_role", null, "select * from fn_conversas_do_dia_base($1,$2,$3)", [ORG, ...DIA])).rows.map((r) => [
      r.conversation_id as string,
      r,
    ]),
  );
const soma = async (atual = false, followup: string[] = []) =>
  (await como("service_role", null, "select fn_conversas_do_dia($1,$2,$3,$4,$5::uuid[]) as j", [ORG, ...DIA, atual, followup])).rows[0].j;

const c: Record<string, Awaited<ReturnType<typeof conversa>>> = {};

beforeAll(async () => {
  seedGov();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,'inv9648','Inv 9648','Inv 9648') on conflict (id) do nothing",
    [ORG],
  );
  await canal(P, "Elementus – Principal", "+5562900000001");
  await canal(P_RECONECTADA, "Elementus – Principal", "+556200000001");
  await canal(F, "Filipi – Elementus", "+5562900000002");

  // Lead novo: escreveu primeiro, no dia, e ninguém respondeu.
  c.novo = await conversa(await contato("+5562911110001"), P);
  await msg(c.novo, "2026-12-22T09:00:00-03:00", "cliente");
  await msg(c.novo, "2026-12-22T09:00:05-03:00", "automacao");

  // Respondeu ao nosso contato do dia anterior.
  c.respondeu = await conversa(await contato("+5562911110002"), P);
  await msg(c.respondeu, "2026-12-21T10:00:00-03:00", "nos");
  await msg(c.respondeu, "2026-12-22T10:00:00-03:00", "cliente");
  await msg(c.respondeu, "2026-12-22T10:05:00-03:00", "nos");

  // Já escrevia no Principal (gravado sem o nono dígito) e apareceu no do Filipi.
  const antiga = await conversa(await contato("+556211110003"), P);
  await msg(antiga, "2026-12-20T10:00:00-03:00", "cliente");
  c.trocou = await conversa(await contato("+5562911110003"), F);
  await msg(c.trocou, "2026-12-22T11:00:00-03:00", "cliente");

  // O mesmo número da empresa, reconectado: não é troca.
  const reconexao = await contato("+5562911110004");
  const antesDaReconexao = await conversa(reconexao, P);
  await msg(antesDaReconexao, "2026-12-20T10:00:00-03:00", "cliente");
  c.reconectou = await conversa(reconexao, P_RECONECTADA);
  // O que mandamos antes da fala dele não conta como resposta.
  await msg(c.reconectou, "2026-12-22T08:00:00-03:00", "nos");
  await msg(c.reconectou, "2026-12-22T11:30:00-03:00", "cliente");

  // Seria novo, mas o telefone está na base antiga.
  c.conhecido = await conversa(await contato("+5562911110005"), P);
  await msg(c.conhecido, "2026-12-22T12:00:00-03:00", "cliente");
  await como("service_role", null, "select fn_registrar_contatos_conhecidos($1,$2,'teste')", [ORG, ["556211110005", "123"]]);

  // Só mensagem nossa.
  c.so_nossa = await conversa(await contato("+5562911110006"), P);
  await msg(c.so_nossa, "2026-12-22T13:00:00-03:00", "nos");

  // Fora da conta.
  c.grupo = await conversa(await contato(null), P, true);
  await msg(c.grupo, "2026-12-22T14:00:00-03:00", "cliente");
  c.equipe = await conversa(await contato("+5562911110007", "equipe"), P);
  await msg(c.equipe, "2026-12-22T14:00:00-03:00", "cliente");
  c.equipe_pelo_cadastro = await conversa(await contato("+556211110008"), P);
  await msg(c.equipe_pelo_cadastro, "2026-12-22T14:00:00-03:00", "cliente");
  await pool.query("insert into equipe_avisos (organization_id, nome, telefone) values ($1,'Pessoa','+5562911110008')", [ORG]);
  c.numero_da_empresa = await conversa(await contato("+5562900000002"), P);
  await msg(c.numero_da_empresa, "2026-12-22T14:00:00-03:00", "nos");

  // Não é conversa do dia: reação, envio que falhou, e as bordas do fuso.
  c.vazia = await conversa(await contato("+5562911110009"), P);
  await msg(c.vazia, "2026-12-22T15:00:00-03:00", "cliente", { type: "reaction" });
  await msg(c.vazia, "2026-12-22T15:00:00-03:00", "nos", { status: "failed" });
  await msg(c.vazia, "2026-12-21T23:59:59-03:00", "nos");
  await msg(c.vazia, "2026-12-23T00:00:00-03:00", "nos");
});

afterAll(async () => {
  await pool.query("delete from conversas_diarias where organization_id = any($1)", [[ORG, GOV_ORG]]);
  await pool.query("delete from organizations where id = $1", [ORG]).catch(() => undefined);
  await pool.end();
});

describe("a classificação do dia", () => {
  it("lead novo, resposta ao nosso contato e já conhecido não se misturam", async () => {
    const b = await base();
    expect(b.get(c.novo!.id)).toMatchObject({ chegada: "novo", exclusao: null, respondida: false });
    expect(b.get(c.respondeu!.id)).toMatchObject({ chegada: "respondeu_contato", respondida: true });
    expect(b.get(c.conhecido!.id)).toMatchObject({ chegada: "ja_conhecido" });
    expect(b.get(c.trocou!.id)).toMatchObject({ chegada: null });
    expect(b.get(c.so_nossa!.id)).toMatchObject({ chegada: null, do_cliente: false });
  });

  it("troca de número atravessa o nono dígito; reconexão não é troca", async () => {
    const b = await base();
    expect(b.get(c.trocou!.id).troca_de).not.toBeNull();
    expect(b.get(c.reconectou!.id)).toMatchObject({ troca_de: null, respondida: false });
  });

  it("grupo, equipe e número da própria empresa saem; reação, falha e outro dia nem entram", async () => {
    const b = await base();
    expect(b.get(c.grupo!.id).exclusao).toBe("grupo");
    for (const k of ["equipe", "equipe_pelo_cadastro", "numero_da_empresa"]) expect(b.get(c[k]!.id).exclusao, k).toBe("equipe");
    expect(b.has(c.vazia!.id)).toBe(false);
  });

  it("a soma bate com a classificação e não inventa zero", async () => {
    const j = await soma();
    expect(j).toMatchObject({
      total: 6, pessoas: 6, novos_no_dia: 1, responderam_contato: 1, ja_conhecidos: 1, trocas_de_numero: 1,
      so_mensagens_nossas: 1, aguardando_atendimento: 4, grupos_excluidos: 1, equipe_excluida: 3,
      em_followup: null, por_status: null, por_etapa: null, fechados: 0,
      trocas_de_para: [{ de: "Elementus – Principal", para: "Filipi – Elementus", total: 1 }],
    });
    // As duas conexões do mesmo número são uma caixa só.
    expect(j.por_caixa.map((x: { nome: string; total: number }) => [x.nome, x.total])).toEqual([
      ["Elementus – Principal", 5],
      ["Filipi – Elementus", 1],
    ]);
    const agora = await soma(true, [randomUUID()]);
    expect(agora).toMatchObject({ em_followup: 0, por_status: { open: 6 } });
  });
});

describe("isolamento", () => {
  const LER = "select organization_id from conversas_diarias";

  it("gerente lê só a própria empresa, atendente não lê, ninguém escreve", async () => {
    for (const o of [ORG, GOV_ORG]) {
      await como("service_role", null, "insert into conversas_diarias (organization_id, dia, total) values ($1,'2026-12-22',1) on conflict do nothing", [o]);
    }
    expect((await como("authenticated", gerente, LER)).rows).toEqual([{ organization_id: GOV_ORG }]);
    expect((await como("authenticated", agente, LER)).rowCount).toBe(0);
    await expect(
      como("authenticated", gerente, "insert into conversas_diarias (organization_id, dia, total) values ($1,'2026-12-21',1)", [GOV_ORG]),
    ).rejects.toThrow(/permission denied/);
  });

  it("as funções e a lista de conhecidos são só do servidor", async () => {
    await expect(como("authenticated", gerente, "select fn_conversas_do_dia($1,$2,$3,false)", [ORG, ...DIA])).rejects.toThrow(/permission denied/);
    await expect(como("authenticated", gerente, "select 1 from contatos_conhecidos")).rejects.toThrow(/permission denied/);
  });

  it("a lista de conhecidos guarda só o hash, diferente por empresa", async () => {
    const r = await pool.query(
      "select count(*)::int as n, bool_and(chave_hash <> fn_hash_do_telefone($2,'+5562911110005')) as outra from contatos_conhecidos where organization_id = $1",
      [ORG, GOV_ORG],
    );
    expect(r.rows[0]).toEqual({ n: 1, outra: true });
  });
});
