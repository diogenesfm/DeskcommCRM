import { beforeAll, describe, expect, it } from "vitest";

import { respondidaPeloCelular } from "@/lib/inbox/respondida-pelo-celular";

import { GOV_ORG, GOV_SESSION, columnExists, seedGov, sql } from "./gov-helpers";

/**
 * Conversa respondida pelo celular sai da Fila (migration 9636).
 *
 * Prova no banco que:
 *  1. `fn_marcar_respondida_pelo_celular` guarda o instante MAIS NOVO (lote
 *     atrasado do WAHA não volta o carimbo para trás);
 *  2. o campo calculado `respondida_pelo_celular(conversations)` responde o MESMO
 *     que o espelho TypeScript (`lib/inbox/respondida-pelo-celular.ts`) — é o
 *     banco que filtra a Fila e a tela que decide o selo e o tempo real;
 *  3. o cliente que escreve depois da resposta devolve a conversa à Fila;
 *  4. só o `service_role` carimba.
 *
 * Namespace 4080/3080 (livre).
 */

const CONV = "cccccccc-4080-4000-8000-000000000001";
const CONTATO = "cccccccc-3080-4000-8000-000000000001";

function respondidaNoBanco(): boolean {
  return (
    sql(
      `select public.respondida_pelo_celular(c) from public.conversations c where c.id = '${CONV}';`,
    ) === "t"
  );
}

function linha(): { respondida_pelo_celular_em: string | null; last_inbound_at: string | null } {
  const [em, inbound] = sql(
    `select coalesce(to_char(respondida_pelo_celular_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '') || '|' ||
            coalesce(to_char(last_inbound_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '')
       from public.conversations where id = '${CONV}';`,
  ).split("|");
  return { respondida_pelo_celular_em: em || null, last_inbound_at: inbound || null };
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTATO}', '${GOV_ORG}', 'Respondida pelo celular')
      on conflict do nothing;
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, last_inbound_at, awaiting_since)
      values ('${CONV}', '${GOV_ORG}', '${CONTATO}', '${GOV_SESSION}', 'open',
              '2026-12-18 10:00:00+00', '2026-12-18 10:00:00+00')
      on conflict (id) do update
        set last_inbound_at = excluded.last_inbound_at, respondida_pelo_celular_em = null;
  `);
});

describe("respondida pelo celular — banco", () => {
  it("a coluna existe", () => {
    expect(columnExists("conversations", "respondida_pelo_celular_em")).toBe(true);
  });

  it("sem resposta pelo celular → aguarda (banco e espelho concordam)", () => {
    expect(respondidaNoBanco()).toBe(false);
    expect(respondidaPeloCelular(linha())).toBe(false);
  });

  it("resposta pelo celular depois do cliente → respondida (banco e espelho concordam)", () => {
    sql(`select public.fn_marcar_respondida_pelo_celular('${CONV}', '2026-12-18 10:05:00+00');`);
    expect(respondidaNoBanco()).toBe(true);
    expect(respondidaPeloCelular(linha())).toBe(true);
  });

  it("lote atrasado não volta o carimbo para trás", () => {
    sql(`select public.fn_marcar_respondida_pelo_celular('${CONV}', '2026-12-18 09:00:00+00');`);
    expect(linha().respondida_pelo_celular_em).toBe("2026-12-18T10:05:00.000000Z");
    expect(respondidaNoBanco()).toBe(true);
  });

  it("o cliente escreve de novo → volta para a Fila (banco e espelho concordam)", () => {
    sql(`update public.conversations set last_inbound_at = '2026-12-18 10:06:00+00' where id = '${CONV}';`);
    expect(respondidaNoBanco()).toBe(false);
    expect(respondidaPeloCelular(linha())).toBe(false);
  });

  it("só o service_role carimba; o campo calculado é legível por quem lê a conversa", () => {
    const pode = (papel: string, fn: string) =>
      sql(`select has_function_privilege('${papel}', '${fn}', 'execute');`) === "t";
    const marcar = "public.fn_marcar_respondida_pelo_celular(uuid, timestamptz)";
    const campo = "public.respondida_pelo_celular(public.conversations)";
    expect(pode("service_role", marcar)).toBe(true);
    expect(pode("authenticated", marcar)).toBe(false);
    expect(pode("anon", marcar)).toBe(false);
    expect(pode("authenticated", campo)).toBe(true);
    expect(pode("anon", campo)).toBe(false);
  });
});
