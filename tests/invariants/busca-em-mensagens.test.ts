import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

/**
 * A BUSCA EM MENSAGENS (migration 9649) contra o banco de verdade: o que casa, o
 * que fica de fora, a paginação, o índice — e que a sessão da pessoa NÃO executa
 * a função, que lê sem RLS e diria se uma palavra existe em conversa alheia.
 */
const ORG = "96490000-0000-4000-8000-0000000000a1";
const OUTRA = "96490000-0000-4000-8000-0000000000b1";
const CONVERSA = "96490000-2222-4000-8000-0000000000a1";
const id = (n: number) => `96490000-3333-4000-8000-${String(n).padStart(12, "0")}`;

function buscar(principal: string, padroes: string[], resto = ""): string[] {
  const linha = lastLine(sql(`
    set role service_role;
    select coalesce(string_agg(right(message_id::text, 2), ',' order by sent_at desc, message_id desc), '-')
      from public.fn_mensagens_da_busca('${ORG}', '${principal}', array[${padroes.map((p) => `'${p}'`).join(",")}]${resto});
  `));
  return linha === "-" ? [] : linha.split(",");
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'inv-9649-a', 'Inv 9649 A', 'Inv 9649 A'),
      ('${OUTRA}', 'inv-9649-b', 'Inv 9649 B', 'Inv 9649 B') on conflict (id) do nothing;
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      select ('96490000-1111-4000-8000-0000000000' || s)::uuid, o::uuid, 'inv-9649-' || s, '\\x00'::bytea
        from (values ('a1', '${ORG}'), ('b1', '${OUTRA}')) v(s, o) on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, display_name, phone_number)
      select ('96490000-4444-4000-8000-0000000000' || s)::uuid, o::uuid, 'Inv ' || s, t
        from (values ('a1', '${ORG}', '+5511900009649'), ('b1', '${OUTRA}', '+5511900009650')) v(s, o, t) on conflict (id) do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id)
      select ('96490000-2222-4000-8000-0000000000' || s)::uuid, o::uuid,
             ('96490000-4444-4000-8000-0000000000' || s)::uuid, ('96490000-1111-4000-8000-0000000000' || s)::uuid
        from (values ('a1', '${ORG}'), ('b1', '${OUTRA}')) v(s, o) on conflict (id) do nothing;
    insert into public.messages (id, organization_id, conversation_id, contact_id, channel_session_id, type, direction, status, body, sent_at, revoked_at, metadata)
      select v.id::uuid, v.org::uuid, ('96490000-2222-4000-8000-0000000000' || v.s)::uuid,
             ('96490000-4444-4000-8000-0000000000' || v.s)::uuid, ('96490000-1111-4000-8000-0000000000' || v.s)::uuid,
             v.tipo, 'inbound', 'delivered', v.body, v.em::timestamptz, v.apagada::timestamptz, v.meta::jsonb
        from (values
          ('${id(1)}', '${ORG}', 'a1', 'text', 'Pode mandar o ORÇAMENTO do notebook?', '2026-01-01', null, '{}'),
          ('${id(2)}', '${ORG}', 'a1', 'text', 'orcamento aprovado', '2026-02-01', null, '{}'),
          ('${id(3)}', '${ORG}', 'a1', 'text', 'orçamento apagado', '2026-03-01', '2026-03-02', '{}'),
          ('${id(4)}', '${ORG}', 'a1', 'text', 'orçamento oculto', '2026-03-01', null, '{"crm_hidden_at":"2026-03-02"}'),
          ('${id(5)}', '${ORG}', 'a1', 'reaction', 'orçamento', '2026-03-01', null, '{}'),
          ('${id(6)}', '${OUTRA}', 'b1', 'text', 'orçamento da outra empresa', '2026-03-01', null, '{}'),
          ('${id(7)}', '${ORG}', 'a1', 'text', 'desconto de 100% hoje', '2026-04-01', null, '{}')
        ) v(id, org, s, tipo, body, em, apagada, meta) on conflict (id) do nothing;
  `);
});

describe("fn_mensagens_da_busca", () => {
  it("acha sem acento e sem caixa, do mais novo ao mais antigo, só o que se pode mostrar", () => {
    expect(buscar("%orcamento%", ["%orcamento%"])).toEqual(["02", "01"]);
  });

  it("exige todas as palavras, em qualquer ordem", () => {
    expect(buscar("%orcamento%", ["%notebook%", "%orcamento%"])).toEqual(["01"]);
  });

  it("curinga escapado é texto", () => {
    expect(buscar("%100\\%%", ["%100\\%%"])).toEqual(["07"]);
    expect(buscar("%1\\%0%", ["%1\\%0%"])).toEqual([]);
  });

  it("limita à conversa e pagina pelo último achado", () => {
    expect(buscar("%orcamento%", ["%orcamento%"], `, '${CONVERSA}', null, null, null, 1`)).toEqual(["02"]);
    expect(buscar("%orcamento%", ["%orcamento%"], `, '${CONVERSA}', null, '2026-02-01', '${id(2)}'`)).toEqual(["01"]);
    expect(buscar("%orcamento%", ["%orcamento%"], `, '${OUTRA}'`)).toEqual([]);
  });

  it("limita às conexões pedidas", () => {
    const canal = (s: string) => `, null, array['96490000-1111-4000-8000-0000000000${s}']::uuid[]`;
    expect(buscar("%orcamento%", ["%orcamento%"], canal("a1"))).toEqual(["02", "01"]);
    expect(buscar("%orcamento%", ["%orcamento%"], canal("b1"))).toEqual([]);
  });

  it("a sessão da pessoa e o anônimo não executam", () => {
    const pode = lastLine(sql(`
      select string_agg(has_function_privilege(r, 'public.fn_mensagens_da_busca(uuid,text,text[],uuid,uuid[],timestamptz,uuid,integer)', 'execute')::text, ',')
        from unnest(array['anon','authenticated','service_role']) with ordinality u(r, n);
    `));
    expect(pode).toBe("false,false,true");
  });

  it("o índice atende a busca", () => {
    const plano = sql(`
      set enable_seqscan = off; set enable_indexscan = off;
      explain (costs off) select id from public.messages m
       where m.body is not null and lower(public.f_unaccent(m.body)) like '%orcamento%';
    `);
    expect(plano).toContain("idx_messages_corpo_sem_acento_trgm");
  });
});
