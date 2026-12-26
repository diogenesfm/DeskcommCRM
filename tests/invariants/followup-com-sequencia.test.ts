/**
 * Follow-up com sequência (migration 9652, docs/specs/followup-com-sequencia.md).
 *
 * O livro é só do servidor; cada conversa tem no máximo uma sequência ativa;
 * `fn_encerrar_followups` cancela o que perdeu o motivo e só isso; e anonimizar
 * o contato apaga os textos escritos para ele.
 */
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN as admin, GOV_ORG as org, GOV_SESSION as canal, seedGov } from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);
const contatos: string[] = [];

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

/** Uma conversa com sequência preparada há uma hora: a primeira mensagem já foi enviada, a segunda espera. */
async function preparada(): Promise<{ contato: string; conversa: string; sequencia: string }> {
  const [contato, conversa, sequencia] = [randomUUID(), randomUUID(), randomUUID()];
  contatos.push(contato);
  await query("insert into contacts (id, organization_id, name, source, phone_number) values ($1,$2,'Maria','whatsapp',$3)", [
    contato, org, `+55629${Math.floor(10000000 + Math.random() * 89999999)}`,
  ]);
  await query(
    "insert into conversations (id, organization_id, contact_id, channel_session_id, status, last_inbound_at, last_outbound_at) values ($1,$2,$3,$4,'open',now() - interval '3 days',now() - interval '2 days')",
    [conversa, org, contato, canal],
  );
  await query("insert into followup_sequencias (id, organization_id, conversation_id, contact_id, escrita, created_at) values ($1,$2,$3,$4,'textos',now() - interval '1 hour')", [sequencia, org, conversa, contato]);
  await query(
    `insert into followup_sequencia_mensagens (organization_id, sequencia_id, contact_id, ordem, apos_horas, vence_em, texto, status)
     values ($1,$2,$3,1,24,now(),'Oi, Maria','enviada'), ($1,$2,$3,2,48,now(),'Oi de novo, Maria','pendente')`,
    [org, sequencia, contato],
  );
  return { contato, conversa, sequencia };
}

const estado = async (sequencia: string) => {
  const s = (await query("select status, motivo from followup_sequencias where id = $1", [sequencia])).rows[0];
  const m = (await query("select status from followup_sequencia_mensagens where sequencia_id = $1 order by ordem", [sequencia])).rows.map((r) => r.status);
  return [s.status, s.motivo, ...m];
};
const encerrar = async (conversa: string | null = null) => (await query("select fn_encerrar_followups($1,$2) n", [org, conversa])).rows[0].n as number;

beforeAll(() => seedGov());
afterAll(async () => {
  await query("delete from conversations where contact_id = any($1)", [contatos]);
  await query("delete from contacts where id = any($1)", [contatos]);
  await pool.end();
});

describe("follow-up com sequência: o livro", () => {
  it("é só do servidor: nem o admin lê, escreve ou chama a função", async () => {
    for (const comando of [
      "select 1 from followup_sequencias",
      "select 1 from followup_sequencia_mensagens",
      "delete from followup_sequencia_mensagens",
      `select fn_encerrar_followups('${org}')`,
    ]) {
      await expect(comoAdmin(comando)).rejects.toThrow(/permission denied/);
    }
    // Controle positivo: a mesma sessão lê o que é dela.
    expect((await comoAdmin(`select 1 from organizations where id = '${org}'`)).rowCount).toBe(1);
  });

  it("uma sequência ativa por conversa, e prazos dentro do limite", async () => {
    const { contato, conversa } = await preparada();
    await expect(query("insert into followup_sequencias (organization_id, conversation_id, contact_id, escrita) values ($1,$2,$3,'ia')", [org, conversa, contato])).rejects.toThrow(/duplicate key/);
    await expect(query("insert into followup_de_anuncios_config (organization_id, sequencia_horas) values ($1,'{}')", [org])).rejects.toThrow(/followup_config_sequencia_check/);
    await expect(query("insert into followup_de_anuncios_config (organization_id, sequencia_horas) values ($1,'{0,24}')", [org])).rejects.toThrow(/followup_config_sequencia_check/);
  });
});

describe("fn_encerrar_followups", () => {
  it("deixa em paz quem continua calado", async () => {
    const { conversa, sequencia } = await preparada();
    expect(await encerrar(conversa)).toBe(0);
    expect(await estado(sequencia)).toEqual(["ativa", null, "enviada", "pendente"]);
  });

  const motivos: [string, string, (p: { contato: string; conversa: string }) => Promise<unknown>][] = [
    ["o cliente respondeu", "cliente_respondeu", (p) => query("update conversations set last_inbound_at = now() where id = $1", [p.conversa])],
    ["o contato foi bloqueado", "contato_bloqueado", (p) => query("update contacts set is_blocked = true where id = $1", [p.contato])],
    ["a situação virou Fechou", "venda", (p) => query("insert into situacoes_dos_contatos (organization_id, contact_id, situacao, marcado_por) values ($1,$2,'fechou','pessoa')", [org, p.contato])],
    ["a situação virou Agendou", "agendou", (p) => query("insert into situacoes_dos_contatos (organization_id, contact_id, situacao, marcado_por) values ($1,$2,'agendou','pessoa')", [org, p.contato])],
    ["a situação virou Não fechou", "encerrado", (p) => query("insert into situacoes_dos_contatos (organization_id, contact_id, situacao, marcado_por) values ($1,$2,'nao_fechou','pessoa')", [org, p.contato])],
  ];
  for (const [quando, motivo, fato] of motivos) {
    it(`cancela o que falta quando ${quando}, e guarda o que já saiu`, async () => {
      const p = await preparada();
      const vizinha = await preparada();
      await fato(p);
      expect(await encerrar(p.conversa)).toBe(1);
      expect(await estado(p.sequencia)).toEqual(["cancelada", motivo, "enviada", "cancelada"]);
      expect(await estado(vizinha.sequencia)).toEqual(["ativa", null, "enviada", "pendente"]);
      expect(await encerrar(p.conversa)).toBe(0);
    });
  }
});

describe("anonimizar o contato (LGPD)", () => {
  it("texto novo não entra para contato anonimizado, bloqueado ou pessoal", async () => {
    for (const marca of ["is_anonymized = true, anonymized_at = now()", "is_blocked = true", "is_personal = true"]) {
      const { contato, sequencia } = await preparada();
      await query(`update contacts set ${marca} where id = $1`, [contato]);
      await expect(
        query("insert into followup_sequencia_mensagens (organization_id, sequencia_id, contact_id, ordem, apos_horas, vence_em, texto) values ($1,$2,$3,3,72,now(),'Oi')", [org, sequencia, contato]),
      ).rejects.toThrow(/followup_contato_fora/);
    }
  });

  it("apaga os textos, cancela o que falta e não toca no vizinho", async () => {
    const p = await preparada();
    const vizinha = await preparada();
    await query("select fn_lgpd_cascade_redact_contact($1,$2,gen_random_uuid())", [org, p.contato]);
    const textos = async (s: string) => (await query("select distinct texto from followup_sequencia_mensagens where sequencia_id = $1 order by 1", [s])).rows.map((r) => r.texto);
    expect(await textos(p.sequencia)).toEqual(["[redigido]"]);
    expect(await estado(p.sequencia)).toEqual(["cancelada", "contato_anonimizado", "enviada", "cancelada"]);
    expect(await textos(vizinha.sequencia)).toEqual(["Oi de novo, Maria", "Oi, Maria"]);
  });
});
