/**
 * Termos de outras empresas (migration 9655, docs/specs/separacao-entre-empresas.md):
 * o texto que cita outra empresa não entra, por porta nenhuma, e a lista de uma
 * empresa não vale para a outra.
 */
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG as org, seedGov } from "./gov-helpers";

const pool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`, max: 2 });
const grupo = randomUUID();

const termos = (lista: string[] | null) =>
  pool.query(
    "update organizations set settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{crm}', coalesce(settings->'crm','{}'::jsonb) || jsonb_build_object('termos_de_outras_empresas', $2::jsonb)) where id = $1",
    [org, JSON.stringify(lista)],
  );
const novoGrupo = (nome: string, id = randomUUID()) =>
  pool.query("insert into message_template_groups (id, organization_id, name, ordem) values ($1,$2,$3,1)", [id, org, nome]);

beforeAll(async () => {
  seedGov();
  await termos(null);
  await novoGrupo("Grupo antigo da Padaria São João", grupo);
  await termos(["Padaria São João", "ab"]);
});
afterAll(async () => {
  await pool.query("delete from message_template_groups where organization_id = $1", [org]);
  await pool.query("update organizations set settings = settings #- '{crm,termos_de_outras_empresas}' where id = $1", [org]);
  await pool.end();
});

describe("termos de outras empresas", () => {
  it("recusa com o código próprio, sem depender de acento nem caixa", async () => {
    await expect(novoGrupo("PADARIA SAO JOAO")).rejects.toMatchObject({ code: "OE001", detail: "Padaria São João" });
  });

  it("texto limpo entra, e termo de menos de 3 letras é ignorado", async () => {
    await expect(novoGrupo("abacate")).resolves.toMatchObject({ rowCount: 1 });
  });

  it("texto que já estava salvo não trava a edição de outra coluna", async () => {
    await expect(pool.query("update message_template_groups set ordem = 9 where id = $1", [grupo])).resolves.toMatchObject({ rowCount: 1 });
    await expect(pool.query("update message_template_groups set name = 'Nova Padaria São João' where id = $1", [grupo])).rejects.toMatchObject({ code: "OE001" });
  });

  it("o gatilho está em todas as tabelas de texto", async () => {
    const { rows } = await pool.query(
      "select tgrelid::regclass::text t from pg_trigger where tgname = 'trg_texto_de_outra_empresa' order by 1",
    );
    expect(rows.map((r) => r.t.replace("public.", ""))).toEqual(
      ["ai_agent_versions", "ai_faq_items", "ai_knowledge_sources", "campaign_templates", "followup_flow_versions", "message_template_groups", "message_templates", "org_memory_entries", "org_memory_versions", "playbooks_de_venda", "proposal_templates", "skill_versions"],
    );
  });
});
