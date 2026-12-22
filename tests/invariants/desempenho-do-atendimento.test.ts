/**
 * `fn_desempenho_do_atendimento` e `crm_tasks.concluida_em` (migration 9643) no
 * banco real: o que entra como fala, o que fica de fora, a conversão, as tarefas
 * e o recorte da RLS. O tempo no expediente é testado em `lib/horario-comercial`.
 *
 * Namespace c9643… Sem PII: @invariant.test.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const id = (grupo: string, n: number) => `c9643${grupo}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id("000", 1);
const ORG_2 = id("000", 2);
const ANA = id("111", 1);
const BIA = id("111", 2);
const GERENTE = id("111", 3);
const DE_FORA = id("111", 4);
const SESSAO = id("222", 1);
const SESSAO_2 = id("222", 2);
const contato = (n: number) => id("444", n);
const conversa = (n: number) => id("555", n);

const DE = "2026-07-10T00:00:00+00";
const ATE = "2026-07-17T00:00:00+00";

/** 1 nova da Ana · 2 cliente antiga da Bia · 3 equipe · 4 pessoal · 5 grupo · 6 outra organização · 7 pendente de hoje */
beforeAll(() => {
  const conv = (n: number, org: string, sessao: string, dono: string, status: string, grupo = false) =>
    `('${conversa(n)}', '${org}', '${contato(n)}', '${sessao}', '${status}', '${dono}', '${DE}', 'user', ${grupo}, ${n === 7 ? "now()" : `'2026-07-15T12:00:00+00'`}, ${n === 7 ? "now()" : `'2026-07-15T12:00:00+00'`})`;
  const msg = (n: number, dir: string, via: string, user: string | null, em: string, extra = "'text', 'sent'") =>
    `('${n === 6 ? ORG_2 : ORG}', '${conversa(n)}', '${n === 6 ? SESSAO_2 : SESSAO}', '${contato(n)}', ${extra}, '${dir}', '${via}', ${user ? `'${user}'` : "null"}, ${em})`;
  sql(`
    insert into auth.users (id, email) values
      ('${ANA}', 'c9643-ana@invariant.test'), ('${BIA}', 'c9643-bia@invariant.test'),
      ('${GERENTE}', 'c9643-gerente@invariant.test'), ('${DE_FORA}', 'c9643-fora@invariant.test')
    on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'c9643-a', 'C9643 A', 'C9643 A'), ('${ORG_2}', 'c9643-b', 'C9643 B', 'C9643 B')
    on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ANA}', '${ORG}', 'agent', now()), ('${BIA}', '${ORG}', 'agent', now()),
      ('${GERENTE}', '${ORG}', 'manager', now()), ('${DE_FORA}', '${ORG_2}', 'manager', now())
    on conflict do nothing;
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, display_name) values
      ('${SESSAO}', '${ORG}', 'c9643-s1', '\\x00'::bytea, 'C9643'), ('${SESSAO_2}', '${ORG_2}', 'c9643-s2', '\\x00'::bytea, 'C9643 B');
    insert into public.contacts (id, organization_id, display_name, contact_type, is_personal) values
      ('${contato(1)}', '${ORG}', 'C9643 1', 'cliente', false), ('${contato(2)}', '${ORG}', 'C9643 2', 'cliente', false),
      ('${contato(3)}', '${ORG}', 'C9643 3', 'equipe', false), ('${contato(4)}', '${ORG}', 'C9643 4', 'cliente', true),
      ('${contato(5)}', '${ORG}', 'C9643 5', 'cliente', false), ('${contato(6)}', '${ORG_2}', 'C9643 6', 'cliente', false),
      ('${contato(7)}', '${ORG}', 'C9643 7', 'cliente', false);
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at, assignee_kind, is_group, last_message_at, last_inbound_at)
    values
      ${conv(1, ORG, SESSAO, ANA, "claimed")}, ${conv(2, ORG, SESSAO, BIA, "closed")}, ${conv(3, ORG, SESSAO, ANA, "claimed")},
      ${conv(4, ORG, SESSAO, ANA, "claimed")}, ${conv(5, ORG, SESSAO, ANA, "claimed", true)},
      ${conv(6, ORG_2, SESSAO_2, DE_FORA, "claimed")}, ${conv(7, ORG, SESSAO, ANA, "claimed")};
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type, status, direction, sent_via, sent_by_user_id, sent_at)
    values
      ${msg(1, "inbound", "crm", null, "'2026-07-13T12:00:00+00'")},
      ${msg(1, "outbound", "automation", null, "'2026-07-13T12:00:05+00'")},
      ${msg(1, "outbound", "crm", ANA, "'2026-07-13T12:01:00+00'", "'text', 'failed'")},
      ${msg(1, "inbound", "crm", null, "'2026-07-13T12:02:00+00'", "'reaction', 'received'")},
      ${msg(1, "outbound", "ai", null, "'2026-07-13T12:03:00+00'")},
      ${msg(1, "outbound", "external_device", null, "'2026-07-13T12:10:00+00'")},
      ${msg(2, "inbound", "crm", null, "'2026-06-01T12:00:00+00'")},
      ${msg(2, "inbound", "crm", null, "'2026-07-13T13:00:00+00'")},
      ${msg(2, "outbound", "crm", BIA, "'2026-07-13T13:05:00+00'")},
      ${msg(3, "inbound", "crm", null, "'2026-07-13T12:00:00+00'")},
      ${msg(4, "inbound", "crm", null, "'2026-07-13T12:00:00+00'")},
      ${msg(5, "inbound", "crm", null, "'2026-07-13T12:00:00+00'")},
      ${msg(6, "inbound", "crm", null, "'2026-07-13T12:00:00+00'")},
      ${msg(7, "outbound", "crm", ANA, "now() - interval '3 hours'")},
      ${msg(7, "inbound", "crm", null, "now() - interval '2 hours'")},
      ${msg(7, "outbound", "automation", null, "now() - interval '1 hour'")};

    -- A mensagem do cliente reabriu a conversa 2; encerra de novo.
    update public.conversations set status = 'closed' where id = '${conversa(2)}';

    insert into public.crm_tasks (organization_id, title, due_date, status, assigned_to) values
      ('${ORG}', 'c9643 atrasada', '2026-07-14T15:00:00+00', 'pending', '${ANA}'),
      ('${ORG}', 'c9643 cancelada', '2026-07-14T15:00:00+00', 'cancelled', '${ANA}'),
      ('${ORG}', 'c9643 sem prazo', null, 'pending', '${ANA}'),
      ('${ORG}', 'c9643 feita tarde', '2026-07-14T15:00:00+00', 'done', '${BIA}'),
      ('${ORG}', 'c9643 hoje', now(), 'done', '${BIA}');
  `);
});

interface Saida {
  conversas: { dono: string | null; aberta: boolean; falas: [number, string, string | null][] }[];
  pendentes: { dono: string; falas: [number, string, null][] }[];
  conversao: Record<string, number>;
  tarefas: Record<string, number>;
}

function como(user: string, dono: string | null = null, ate = ATE): Saida {
  const out = sql(`
    set role authenticated;
    do $c$ begin perform set_config('request.jwt.claims', '{"sub":"${user}"}', false); end $c$;
    select public.fn_desempenho_do_atendimento('${ORG}', '${DE}', '${ate}', ${dono ? `'${dono}'` : "null"});
  `);
  return JSON.parse(out.split("\n").pop()!) as Saida;
}

describe("fn_desempenho_do_atendimento", () => {
  it("só falas de clientes: sem equipe, pessoal, grupo, outra organização, automação, falha e reação", () => {
    const r = como(GERENTE);
    expect(r.conversas.map((c) => c.dono).sort()).toEqual([ANA, ANA, null].sort());
    const primeira = r.conversas.find((c) => c.falas[0]![0] === Date.parse("2026-07-13T12:00:00Z"))!;
    expect(primeira.aberta).toBe(true);
    expect(primeira.falas.map((f) => f[1])).toEqual(["c", "i", "p"]);
    // Reabrir tira o responsável: quem respondeu vem na própria fala.
    const bia = r.conversas.find((c) => c.dono === null)!;
    expect(bia).toMatchObject({ aberta: false });
    expect(bia.falas.map((f) => [f[1], f[2]])).toEqual([["c", null], ["p", BIA]]);
  });

  it("pendente é a conversa aberta cuja última fala é do cliente; automação não responde", () => {
    const r = como(GERENTE);
    expect(r.pendentes).toHaveLength(1);
    expect(r.pendentes[0]).toMatchObject({ dono: ANA });
    expect(r.pendentes[0]!.falas).toHaveLength(1);
    expect(como(GERENTE, BIA).pendentes).toEqual([]);
  });

  it("novo contato é quem nunca tinha falado antes do período", () => {
    expect(como(GERENTE).conversao).toEqual({ novos: 1, agendaram: 0, com_proposta: 0, compraram: 0 });
    sql(`insert into public.situacoes_dos_contatos (organization_id, contact_id, situacao, agendou_em, fechou_em)
         values ('${ORG}', '${contato(1)}', 'fechou', '2026-07-14T12:00:00+00', '2026-07-15T12:00:00+00')
         on conflict do nothing;`);
    expect(como(GERENTE).conversao).toEqual({ novos: 1, agendaram: 1, com_proposta: 0, compraram: 1 });
    expect(como(GERENTE, ANA).conversao.novos).toBe(1);
    expect(como(GERENTE, BIA).conversao.novos).toBe(0);
    // Reaberta e sem responsável, continua de quem respondeu.
    sql(`insert into public.messages (organization_id, conversation_id, channel_session_id, contact_id, type, status, direction, sent_via, sent_by_user_id, sent_at)
         values ('${ORG}', '${conversa(1)}', '${SESSAO}', '${contato(1)}', 'text', 'sent', 'outbound', 'crm', '${BIA}', '2026-07-13T14:00:00+00');`);
    expect(como(GERENTE, BIA).conversao.novos).toBe(1);
  });

  it("tarefas: cancelada e sem prazo fora; concluída depois do dia não está no prazo", () => {
    expect(como(GERENTE).tarefas).toEqual({ com_prazo: 2, no_prazo: 0, em_atraso: 1 });
    expect(como(GERENTE, ANA).tarefas).toEqual({ com_prazo: 1, no_prazo: 0, em_atraso: 1 });
    expect(como(GERENTE, BIA, "2100-01-01T00:00:00+00").tarefas).toEqual({ com_prazo: 2, no_prazo: 1, em_atraso: 0 });
  });

  it("gerente de outra organização não lê nada desta", () => {
    const r = como(DE_FORA);
    expect(r.conversas).toEqual([]);
    expect(r.pendentes).toEqual([]);
    expect(r.conversao.novos).toBe(0);
    expect(r.tarefas.com_prazo).toBe(0);
  });

  it("visitante sem sessão não executa", () => {
    expect(
      sql(`select has_function_privilege('anon', 'public.fn_desempenho_do_atendimento(uuid,timestamptz,timestamptz,uuid)', 'execute');`),
    ).toBe("f");
  });
});

describe("crm_tasks.concluida_em", () => {
  it("carimba ao concluir, não muda em edição posterior e limpa ao reabrir", () => {
    const ler = () =>
      sql(`select coalesce(concluida_em::text, 'nulo') from public.crm_tasks where organization_id = '${ORG}' and title like 'c9643 atrasada%';`);
    const mudar = (campo: string) =>
      sql(`update public.crm_tasks set ${campo} where organization_id = '${ORG}' and title like 'c9643 atrasada%';`);
    expect(ler()).toBe("nulo");
    mudar("status = 'done'");
    const carimbo = ler();
    expect(carimbo).not.toBe("nulo");
    mudar("title = 'c9643 atrasada, editada'");
    mudar("concluida_em = '2020-01-01'");
    expect(ler()).toBe(carimbo);
    mudar("status = 'pending'");
    expect(ler()).toBe("nulo");
  });
});
