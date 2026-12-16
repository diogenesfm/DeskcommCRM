import { beforeAll, describe, expect, it } from "vitest";

import {
  countAs,
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_CONV_UNASSIGNED,
  GOV_MANAGER,
  GOV_ORG,
  GOV_SESSION,
  indexExists,
  seedGov,
  sql,
  tableExists,
  writeCountAs,
} from "./gov-helpers";

/**
 * CONVERSA DO USUÁRIO (migration 9632, docs/specs/menu-do-botao-direito.md).
 *
 * Silenciar e favoritar valem SÓ para quem fez: a linha de uma pessoa não pode
 * aparecer para outra, e ninguém escreve pela sessão (só as rotas, com o
 * service_role).
 *
 * ─── SABOTAGEM ───────────────────────────────────────────────────────────
 * - Tirar `and user_id = auth.uid()` da policy: cai "cada um vê só a sua linha".
 * - `grant insert ... to authenticated`: cai "a sessão não escreve".
 * Linha para reverter: `supabase/migrations/20261215120000_9632_conversa_do_usuario.sql`
 * (e o apêndice 9632 no fim de `supabase/baseline.sql`).
 */
describe("conversa_do_usuario: silenciar e favoritar por pessoa (9632)", () => {
  beforeAll(() => {
    seedGov();
    sql(`
      insert into public.conversa_do_usuario (organization_id, conversation_id, user_id, silenciada_ate, favorita_em)
        values ('${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', '${GOV_AGENT_A}', 'infinity', now())
        on conflict (conversation_id, user_id) do update set silenciada_ate = excluded.silenciada_ate;
    `);
  });

  it("a tabela e os índices existem", () => {
    expect(tableExists("conversa_do_usuario")).toBe(true);
    expect(indexExists("idx_conversa_do_usuario_favoritas")).toBe(true);
    expect(indexExists("idx_conversa_do_usuario_silenciadas")).toBe(true);
  });

  it("cada um vê só a sua linha", () => {
    const q = `select count(*) from public.conversa_do_usuario where conversation_id = '${GOV_CONV_UNASSIGNED}';`;
    expect(countAs(GOV_AGENT_A, q)).toBe(1);
    expect(countAs(GOV_AGENT_B, q)).toBe(0);
  });

  it("a sessão não escreve", () => {
    const escrita = () =>
      writeCountAs(
        GOV_AGENT_B,
        `insert into public.conversa_do_usuario (organization_id, conversation_id, user_id, favorita_em)
           values ('${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', '${GOV_AGENT_B}', now())`,
      );
    let linhas = 0;
    try {
      linhas = escrita();
    } catch (err) {
      expect(String((err as { stderr?: string }).stderr ?? err)).toMatch(/permission denied/);
    }
    expect(linhas).toBe(0);
  });

  it("'sempre' é infinity", () => {
    const valor = sql(
      `select silenciada_ate::text from public.conversa_do_usuario where conversation_id = '${GOV_CONV_UNASSIGNED}' and user_id = '${GOV_AGENT_A}';`,
    ).trim();
    expect(valor).toContain("infinity");
  });
});

/** Conversa sintética da limpeza — nenhum dado de pessoa real (LGPD). */
const CONTATO_LIMPEZA = "dddd9632-0000-4000-8000-000000000001";
const CONVERSA_LIMPEZA = "dddd9632-1111-4000-8000-000000000001";
const RECEBIDA = "dddd9632-2222-4000-8000-000000000001";
const ENVIADA = "dddd9632-2222-4000-8000-000000000002";
const APAGADA = "dddd9632-2222-4000-8000-000000000003";
const JA_OCULTA = "dddd9632-2222-4000-8000-000000000004";

function chaves(mensagem: string): string {
  return sql(
    `select coalesce(string_agg(k, ',' order by k), '') from public.messages, jsonb_object_keys(metadata) k where id = '${mensagem}' and k like 'crm_hidden%';`,
  ).trim();
}

describe("fn_limpar_conversa: limpar e desfazer (9632)", () => {
  beforeAll(() => {
    seedGov();
    sql(`
      insert into public.contacts (id, organization_id, display_name)
        values ('${CONTATO_LIMPEZA}', '${GOV_ORG}', 'Prova limpeza') on conflict (id) do nothing;
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
        values ('${CONVERSA_LIMPEZA}', '${GOV_ORG}', '${CONTATO_LIMPEZA}', '${GOV_SESSION}', 'open')
        on conflict do nothing;
      insert into public.messages (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, body, revoked_at, metadata)
        values
          ('${RECEBIDA}', '${GOV_ORG}', '${CONVERSA_LIMPEZA}', '${GOV_SESSION}', '${CONTATO_LIMPEZA}', 'text', 'inbound', 'oi', null, '{}'),
          ('${ENVIADA}', '${GOV_ORG}', '${CONVERSA_LIMPEZA}', '${GOV_SESSION}', '${CONTATO_LIMPEZA}', 'text', 'outbound', 'olá', null, '{}'),
          ('${APAGADA}', '${GOV_ORG}', '${CONVERSA_LIMPEZA}', '${GOV_SESSION}', '${CONTATO_LIMPEZA}', 'text', 'inbound', 'x', now(), '{}'),
          ('${JA_OCULTA}', '${GOV_ORG}', '${CONVERSA_LIMPEZA}', '${GOV_SESSION}', '${CONTATO_LIMPEZA}', 'text', 'inbound', 'y', null,
           '{"crm_hidden_at": "2026-12-01T00:00:00Z", "crm_hidden_by": null}')
        on conflict (id) do nothing;
    `);
  });

  it("limpar oculta só a recebida não apagada e marca a conversa", () => {
    const n = sql(
      `select public.fn_limpar_conversa('${GOV_ORG}', '${CONVERSA_LIMPEZA}', '${GOV_MANAGER}', false);`,
    ).trim();
    expect(n).toBe("1");
    expect(chaves(RECEBIDA)).toBe("crm_hidden_at,crm_hidden_by,crm_hidden_pela_limpeza");
    expect(chaves(ENVIADA)).toBe("");
    expect(chaves(APAGADA)).toBe("");
    expect(chaves(JA_OCULTA)).toBe("crm_hidden_at,crm_hidden_by");
    expect(
      sql(`select metadata ? 'crm_limpa_em' from public.conversations where id = '${CONVERSA_LIMPEZA}';`).trim(),
    ).toBe("t");
  });

  it("desfazer devolve só o que a limpeza ocultou", () => {
    sql(`select public.fn_limpar_conversa('${GOV_ORG}', '${CONVERSA_LIMPEZA}', '${GOV_MANAGER}', true);`);
    expect(chaves(RECEBIDA)).toBe("");
    expect(chaves(JA_OCULTA)).toBe("crm_hidden_at,crm_hidden_by");
    expect(
      sql(`select metadata ? 'crm_limpa_em' from public.conversations where id = '${CONVERSA_LIMPEZA}';`).trim(),
    ).toBe("f");
  });

  it("a sessão não executa a função", () => {
    expect(() =>
      countAs(GOV_MANAGER, `select public.fn_limpar_conversa('${GOV_ORG}', '${CONVERSA_LIMPEZA}', '${GOV_MANAGER}', false);`),
    ).toThrow();
  });
});
