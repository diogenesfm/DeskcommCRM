import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

/**
 * LGPD × auditoria do atendimento (migrations 9520 e 9627).
 *
 * O resumo, a próxima mensagem sugerida e os achados são textos que o Claude
 * escreve SOBRE a conversa, e costumam nomear o cliente. Anonimizar o contato
 * tem de apagá-los; a nota, a semana e a primeira resposta ficam (medem o
 * atendimento, sem texto do cliente). A auditoria de OUTRO contato não muda.
 * Desde a 9637: a justificativa e as evidências de cada critério e o motivo da
 * revisão do gestor também somem; a nota de cada critério e a revisada ficam.
 */

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "9627a000-0000-4000-8000-00000000000a";
const SESS = "9627a000-5555-4000-8000-000000000001";
const ALVO = "9627a000-2222-4000-8000-000000000001";
const VIZINHO = "9627a000-2222-4000-8000-000000000002";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'auditoria-lgpd', 'Auditoria LGPD', 'Auditoria LGPD') on conflict (id) do nothing;
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESS}', '${ORG}', 'auditoria-lgpd', '\\x00'::bytea) on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, name) values
      ('${ALVO}',    '${ORG}', 'Maria Silva'),
      ('${VIZINHO}', '${ORG}', 'Joao Pereira')
      on conflict (id) do nothing;
  `);
  for (const contato of [ALVO, VIZINHO]) {
    sql(`
      with conv as (
        insert into public.conversations (organization_id, contact_id, channel_session_id)
        select '${ORG}', '${contato}', '${SESS}'
         where not exists (select 1 from public.conversations where contact_id = '${contato}')
        returning id
      ), c as (
        select id from conv union all select id from public.conversations where contact_id = '${contato}'
      )
      insert into public.auditorias_de_atendimento
        (organization_id, conversation_id, contact_id, semana, nota, primeira_resposta_segundos, achados, resumo, proxima_mensagem)
      select '${ORG}', (select id from c limit 1), '${contato}', date '2026-11-30', 7, 120,
             jsonb_build_array('Cliente ' || n.name || ' perguntou o preço'),
             n.name || ' quer agendar na quinta',
             'Oi ' || n.name || ', podemos confirmar?'
        from (select name from public.contacts where id = '${contato}') n
       where not exists (select 1 from public.auditorias_de_atendimento where contact_id = '${contato}');
    `);
  }
  sql(`
    update public.auditorias_de_atendimento a
       set criterios = jsonb_build_array(jsonb_build_object(
             'criterio', 'clareza', 'nota', 6, 'justificativa', n.name || ' ficou em dúvida', 'evidencias', jsonb_build_array('m1'))),
           nota_final = 60, nota_revisada = 70, motivo_da_revisao = n.name || ' foi bem atendida', revisada_em = now()
      from public.contacts n
     where n.id = a.contact_id and a.organization_id = '${ORG}';
  `);
});

function criterios(contato: string): string {
  return sql(`select criterios::text || '|' || coalesce(nota_revisada::text, '<null>') || '|' || coalesce(motivo_da_revisao, '<null>')
                from public.auditorias_de_atendimento where contact_id = '${contato}';`);
}

function linha(contato: string): string {
  return sql(`select nota || '|' || coalesce(primeira_resposta_segundos::text, '<null>') || '|' || achados::text || '|' ||
                     coalesce(resumo, '<null>') || '|' || coalesce(proxima_mensagem, '<null>')
                from public.auditorias_de_atendimento where contact_id = '${contato}';`);
}

describe("a anonimização de LGPD alcança a auditoria do atendimento do contato", () => {
  it("ANTES: o nome está legível no resumo e na próxima mensagem (controle positivo)", () => {
    expect(linha(ALVO)).toBe(
      '7|120|["Cliente Maria Silva perguntou o preço"]|Maria Silva quer agendar na quinta|Oi Maria Silva, podemos confirmar?',
    );
  });

  it("ANTES: o nome está legível na justificativa do critério e no motivo da revisão (controle positivo)", () => {
    const antes = criterios(ALVO);
    expect(antes).toContain("Maria Silva ficou em dúvida");
    expect(antes).toContain("|70|Maria Silva foi bem atendida");
  });

  it("anonimizar pela cascata real apaga resumo, próxima mensagem e achados, e mantém a nota", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${ALVO}', gen_random_uuid());`);
    expect(linha(ALVO)).toBe("7|120|[]|<null>|<null>");
  });

  it("e apaga a justificativa e as evidências de cada critério e o motivo da revisão, mantendo as notas", () => {
    expect(criterios(ALVO)).toBe('[{"nota": 6, "criterio": "clareza"}]|70|[redigido]');
  });

  it("a auditoria de OUTRO contato não é tocada", () => {
    expect(criterios(VIZINHO)).toContain("Joao Pereira ficou em dúvida");
    expect(linha(VIZINHO)).toBe(
      '7|120|["Cliente Joao Pereira perguntou o preço"]|Joao Pereira quer agendar na quinta|Oi Joao Pereira, podemos confirmar?',
    );
  });
});
