import { describe, expect, it, beforeAll } from "vitest";

import { columnExists, indexExists, seedGov, sql, GOV_ORG, GOV_SESSION } from "./gov-helpers";

/**
 * CATEGORIAS DE CONTATO NO BANCO (migration 9631, docs/specs/categorias-de-contato.md).
 *
 * A conversa guarda a CÓPIA da categoria do contato (`categoria_do_contato`),
 * e é por ela que a lista, as contagens e a notificação separam spam e
 * parceiros. Este arquivo cobra que a cópia nunca fica para trás:
 *
 * ─── SABOTAGEM (cada item derruba os casos marcados) ─────────────────────
 * - Tirar o gatilho `trg_contato_propaga_categoria`: caem "o contato vira spam →
 *   todas as conversas dele viram spam" e "volta a cliente".
 * - Tirar o gatilho `trg_conversa_copia_categoria_do_contato`: cai "conversa nova
 *   nasce com a categoria do contato".
 * - Tirar `'spam'` ou `'equipe'` do CHECK: cai "o CHECK aceita as quatro".
 * Linha para reverter: `supabase/migrations/20261214160000_9631_categorias_de_contato.sql`
 * (e o apêndice 9631 no fim de `supabase/baseline.sql`).
 */

/** Contatos e conversas sintéticos desta prova — nenhum dado de pessoa real (LGPD). */
const CONTATO_SPAM = "dddd9631-0000-4000-8000-000000000001";
const CONTATO_EQUIPE = "dddd9631-0000-4000-8000-000000000002";
/** Contato cliente que recebe a conversa na fusão. */
const CONTATO_FUSAO = "dddd9631-0000-4000-8000-000000000003";
const CONVERSA_ABERTA = "dddd9631-1111-4000-8000-000000000001";
const CONVERSA_FECHADA = "dddd9631-1111-4000-8000-000000000002";
const CONVERSA_EQUIPE = "dddd9631-1111-4000-8000-000000000003";
/** Segunda conexão: um contato tem uma conversa por conexão (uniq_conversations_1to1_per_contact_session). */
const SEGUNDA_CONEXAO = "dddd9631-2222-4000-8000-000000000001";

function categoriaDa(conversa: string): string {
  return sql(
    `select categoria_do_contato from public.conversations where id = '${conversa}';`,
  ).trim();
}

describe("categorias de contato: CHECK, cópia na conversa e gatilhos (9631)", () => {
  beforeAll(() => {
    seedGov();
    sql(`
      do $p$ begin
        insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
          values ('${SEGUNDA_CONEXAO}', '${GOV_ORG}', 'prova-9631', '\\x00'::bytea);
      exception when unique_violation then null;
      end $p$;
      insert into public.contacts (id, organization_id, display_name)
        values ('${CONTATO_SPAM}', '${GOV_ORG}', 'Prova categoria spam'),
               ('${CONTATO_EQUIPE}', '${GOV_ORG}', 'Prova categoria equipe'),
               ('${CONTATO_FUSAO}', '${GOV_ORG}', 'Prova categoria fusão')
        on conflict (id) do nothing;
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
        values ('${CONVERSA_ABERTA}', '${GOV_ORG}', '${CONTATO_SPAM}', '${GOV_SESSION}', 'open'),
               ('${CONVERSA_FECHADA}', '${GOV_ORG}', '${CONTATO_SPAM}', '${SEGUNDA_CONEXAO}', 'closed')
        on conflict do nothing;
    `);
  });

  it("as colunas e o índice existem", () => {
    expect(columnExists("conversations", "categoria_do_contato")).toBe(true);
    expect(columnExists("contacts", "usuario_da_equipe_id")).toBe(true);
    expect(indexExists("idx_conversations_org_categoria")).toBe(true);
  });

  it("o CHECK aceita as quatro e recusa outra palavra", () => {
    for (const categoria of ["spam", "equipe", "fornecedor", "cliente"]) {
      expect(
        sql(
          `update public.contacts set contact_type = '${categoria}' where id = '${CONTATO_EQUIPE}' returning contact_type;`,
        ),
      ).toContain(categoria);
    }
    expect(() =>
      sql(`update public.contacts set contact_type = 'transportadora' where id = '${CONTATO_EQUIPE}';`),
    ).toThrow();
  });

  it("conversa de contato cliente nasce cliente", () => {
    expect(categoriaDa(CONVERSA_ABERTA)).toBe("cliente");
  });

  it("o contato vira spam → todas as conversas dele (aberta e fechada) viram spam", () => {
    sql(`update public.contacts set contact_type = 'spam' where id = '${CONTATO_SPAM}';`);
    expect(categoriaDa(CONVERSA_ABERTA)).toBe("spam");
    expect(categoriaDa(CONVERSA_FECHADA)).toBe("spam");
  });

  it("spam vira fornecedor e depois volta a cliente: as conversas acompanham", () => {
    sql(`update public.contacts set contact_type = 'fornecedor' where id = '${CONTATO_SPAM}';`);
    expect(categoriaDa(CONVERSA_ABERTA)).toBe("fornecedor");
    sql(`update public.contacts set contact_type = 'cliente' where id = '${CONTATO_SPAM}';`);
    expect(categoriaDa(CONVERSA_ABERTA)).toBe("cliente");
    expect(categoriaDa(CONVERSA_FECHADA)).toBe("cliente");
  });

  it("conversa nova nasce com a categoria do contato, mesmo pedindo outra", () => {
    sql(`update public.contacts set contact_type = 'equipe' where id = '${CONTATO_EQUIPE}';`);
    sql(`
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, categoria_do_contato)
        values ('${CONVERSA_EQUIPE}', '${GOV_ORG}', '${CONTATO_EQUIPE}', '${GOV_SESSION}', 'open', 'cliente')
        on conflict do nothing;
    `);
    expect(categoriaDa(CONVERSA_EQUIPE)).toBe("equipe");
  });

  it("a conversa que troca de contato (fusão) copia a categoria do novo", () => {
    sql(`update public.conversations set contact_id = '${CONTATO_FUSAO}' where id = '${CONVERSA_EQUIPE}';`);
    expect(categoriaDa(CONVERSA_EQUIPE)).toBe("cliente");
  });
});
