/**
 * Saldo dos provedores de IA (migration 9647, docs/specs/saldo-dos-provedores-de-ia.md).
 *
 * Contra o banco de verdade: o saldo desconta o custo gravado, a recarga soma, a
 * correção recomeça, uma organização não vê a outra, o atendente não lê, e nem o
 * servidor altera ou apaga um registro.
 */
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { calcularSaldo, linhaDeSaldoSchema } from "@/lib/ai/saldo/calculo";
import { gastoPorTipoSchema } from "@/lib/ai/usage/por-tipo";

import { GOV_ADMIN as admin, GOV_AGENT_A as agente, GOV_MANAGER as gerente, GOV_ORG as org, seedGov } from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const OUTRA_ORG = "dddddddd-0000-4000-8000-000000009647";
const ADMIN_DE_FORA = "dddddddd-1111-4000-8000-000000009647";
const MODELO = "inv9647-modelo";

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

const registrar = (o: string, tipo: "saldo" | "recarga", cents: number) =>
  como(
    "service_role",
    null,
    "insert into saldos_de_provedor_de_ia (organization_id, provider, tipo, valor_cents, valor_informado_cents) values ($1,'google',$2,$3::numeric,$3::bigint)",
    [o, tipo, cents],
  );

const gastar = (o: string, purpose: string, cents: number | null, status = "ok", quando = "clock_timestamp()") =>
  pool.query(
    `insert into llm_calls (organization_id, purpose, provider, model, input_tokens, output_tokens, cost_cents, latency_ms, status, created_at)
     values ($1,$2,'google',$3,100,10,$4,5,$5,${quando})`,
    [o, purpose, MODELO, cents, status],
  );

async function google(papel: "authenticated" | "service_role", user: string | null, o: string) {
  const r = await como(papel, user, "select fn_saldo_dos_provedores($1) as j", [o]);
  const linha = linhaDeSaldoSchema.array().parse(r.rows[0].j).find((l) => l.provider === "google");
  return linha ? calcularSaldo(linha, false, new Date()) : null;
}

beforeAll(async () => {
  seedGov();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,'saldo-outra','Outra','Outra') on conflict (id) do nothing",
    [OUTRA_ORG],
  );
  await pool.query("insert into auth.users (id, email) values ($1, 'admin-9647@invariant.test') on conflict do nothing", [ADMIN_DE_FORA]);
  await pool.query(
    "insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1,$2,'admin',now()) on conflict do nothing",
    [ADMIN_DE_FORA, OUTRA_ORG],
  );
  for (const o of [org, OUTRA_ORG]) {
    await pool.query(
      `insert into ai_provider_credentials (organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, api_key_last4)
       values ($1, 'google', 'inv9647', '\\x00'::bytea, '\\x00'::bytea, '\\x00'::bytea, 'AAAA')`,
      [o],
    );
  }
});

afterAll(async () => {
  await pool.query("delete from llm_calls where model = $1", [MODELO]);
  await pool.query("delete from saldos_de_provedor_de_ia where organization_id = any($1)", [[org, OUTRA_ORG]]);
  await pool.query("delete from ai_provider_credentials where label = 'inv9647'");
  await pool.end();
});

describe("a conta do saldo", () => {
  it("informar, gastar, recarregar e corrigir", async () => {
    await gastar(org, "agent_turn", 40, "ok", "now() - interval '2 days'");
    expect(await google("authenticated", gerente, org)).toMatchObject({ saldo_cents: null, gasto_30d_cents: 40 });

    await registrar(org, "saldo", 1000);
    // O gasto de antes já está dentro do saldo informado: não desconta de novo.
    expect(await google("authenticated", gerente, org)).toMatchObject({ saldo_cents: 1000, gasto_desde_cents: 0 });

    await gastar(org, "auditoria_de_atendimento", 2.5);
    await gastar(org, "auditoria_de_atendimento", null, "erro");
    expect(await google("authenticated", gerente, org)).toMatchObject({ saldo_cents: 997.5, chamadas_sem_custo: 0 });

    await gastar(org, "auditoria_de_atendimento", null);
    expect(await google("authenticated", gerente, org)).toMatchObject({ saldo_cents: 997.5, chamadas_sem_custo: 1 });

    await registrar(org, "recarga", 500);
    expect(await google("authenticated", gerente, org)).toMatchObject({ saldo_cents: 1497.5, total_cents: 1500 });

    await registrar(org, "saldo", 700);
    const corrigido = await google("authenticated", gerente, org);
    expect(corrigido).toMatchObject({ saldo_cents: 700, total_cents: 700, gasto_desde_cents: 0 });
    // Dois dias de uso, 42,5 centavos: 21,25 por dia.
    expect(corrigido!.ritmo_diario_cents).toBeCloseTo(21.25, 1);
    expect(corrigido!.dias_restantes).toBe(32);
  });

  it("o servidor lê o mesmo que a pessoa (porta do token)", async () => {
    expect((await google("service_role", null, org))!.saldo_cents).toBe((await google("authenticated", admin, org))!.saldo_cents);
  });

  it("provedor sem chave ativa sai da lista", async () => {
    await pool.query("update ai_provider_credentials set is_active = false where label = 'inv9647' and organization_id = $1", [OUTRA_ORG]);
    expect(await google("authenticated", ADMIN_DE_FORA, OUTRA_ORG)).toBeNull();
    await pool.query("update ai_provider_credentials set is_active = true where label = 'inv9647' and organization_id = $1", [OUTRA_ORG]);
    expect(await google("authenticated", ADMIN_DE_FORA, OUTRA_ORG)).not.toBeNull();
  });
});

describe("uma organização não alcança a outra", () => {
  const LER = "select organization_id from saldos_de_provedor_de_ia";

  it("cada lado lê só o próprio saldo, e a função não abre a porta", async () => {
    await registrar(OUTRA_ORG, "saldo", 333);
    const da = async (u: string) => new Set((await como("authenticated", u, LER)).rows.map((r) => r.organization_id));
    expect(await da(gerente)).toEqual(new Set([org]));
    expect(await da(ADMIN_DE_FORA)).toEqual(new Set([OUTRA_ORG]));
    expect(await google("authenticated", ADMIN_DE_FORA, OUTRA_ORG)).toMatchObject({ saldo_cents: 333 });
    expect(await google("authenticated", ADMIN_DE_FORA, org)).toBeNull();
    const gasto = await como("authenticated", ADMIN_DE_FORA, "select fn_gasto_de_ia_por_tipo($1, now() - interval '9 days', now()) as j", [org]);
    expect(gasto.rows[0].j).toEqual([]);
  });

  it("atendente da casa não lê", async () => {
    expect((await como("authenticated", agente, LER)).rowCount).toBe(0);
  });

  it("nem o administrador escreve direto, e nem o servidor altera ou apaga", async () => {
    const inserir = "insert into saldos_de_provedor_de_ia (organization_id, provider, tipo, valor_cents, valor_informado_cents) values ($1,'google','saldo',1,1)";
    await expect(como("authenticated", admin, inserir, [org])).rejects.toThrow(/permission denied/);
    for (const papel of ["authenticated", "service_role"] as const) {
      await expect(como(papel, admin, "update saldos_de_provedor_de_ia set valor_cents = 1")).rejects.toThrow(/permission denied/);
      await expect(como(papel, admin, "delete from saldos_de_provedor_de_ia")).rejects.toThrow(/permission denied/);
    }
  });
});

describe("gasto por tipo de uso", () => {
  it("a soma das linhas é o total de fn_uso_de_ia no mesmo período", async () => {
    const args = [org, new Date(Date.now() - 9 * 86_400_000).toISOString(), new Date(Date.now() + 60_000).toISOString()];
    const porTipo = gastoPorTipoSchema.parse(
      (await como("authenticated", gerente, "select fn_gasto_de_ia_por_tipo($1,$2,$3) as j", args)).rows[0].j,
    );
    const total = (await como("authenticated", gerente, "select fn_uso_de_ia($1,$2,$3) as j", args)).rows[0].j.totais;
    expect(porTipo.reduce((s, l) => s + l.custo_cents, 0)).toBeCloseTo(Number(total.custo_cents), 4);
    expect(porTipo.reduce((s, l) => s + l.chamadas, 0)).toBe(Number(total.chamadas));
    expect(porTipo.find((l) => l.purpose === "auditoria_de_atendimento" && l.model === MODELO)).toMatchObject({
      chamadas: 3,
      falhas: 1,
      sem_custo: 1,
      input_tokens: 300,
      custo_cents: 2.5,
    });
  });
});
