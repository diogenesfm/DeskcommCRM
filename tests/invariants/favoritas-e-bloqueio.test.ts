import { beforeAll, describe, expect, it } from "vitest";

import {
  countAs,
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_ORG,
  GOV_SESSION,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

/**
 * FAVORITAR MENSAGEM E BLOQUEAR NÚMERO (migration 9650, docs/specs/acoes-da-mensagem.md).
 * Contato, conversa e mensagem são sintéticos (LGPD).
 */
const CONTATO = "dddd9650-0000-4000-8000-000000000001";
const CONVERSA = "dddd9650-1111-4000-8000-000000000001";
const MENSAGEM = "dddd9650-2222-4000-8000-000000000001";

const contato = () =>
  sql(
    `select contact_type || '|' || coalesce(blocked_from_type, '-') || '|' || is_blocked from public.contacts where id = '${CONTATO}';`,
  ).trim();
const conversa = () =>
  sql(
    `select unread_count_for_assignee || '|' || (awaiting_since is not null) || '|' || categoria_do_contato from public.conversations where id = '${CONVERSA}';`,
  ).trim();
const chega = () =>
  sql(`select public.fn_mark_conversation_message('${CONVERSA}', 'inbound', 'oi', clock_timestamp());`);
const bloquear = (motivo: string) =>
  sql(
    `update public.contacts set is_blocked = true, blocked_reason = '${motivo}', blocked_at = now() where id = '${CONTATO}';`,
  );
const desbloquear = () =>
  sql(
    `update public.contacts set is_blocked = false, blocked_reason = null, blocked_at = null where id = '${CONTATO}';`,
  );

describe("favoritar mensagem e bloquear número (9650)", () => {
  beforeAll(() => {
    seedGov();
    sql(`
      insert into public.contacts (id, organization_id, phone_number, name, contact_type)
        values ('${CONTATO}', '${GOV_ORG}', '+5562900009650', 'Contato 9650', 'fornecedor')
        on conflict (id) do nothing;
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
        values ('${CONVERSA}', '${GOV_ORG}', '${CONTATO}', '${GOV_SESSION}', 'open')
        on conflict (id) do nothing;
      insert into public.messages (id, organization_id, conversation_id, contact_id, channel_session_id, direction, type, status, body, sent_via)
        values ('${MENSAGEM}', '${GOV_ORG}', '${CONVERSA}', '${CONTATO}', '${GOV_SESSION}', 'inbound', 'text', 'delivered', 'oi', 'external_device')
        on conflict (id) do nothing;
      insert into public.mensagens_favoritas (organization_id, message_id, conversation_id, user_id)
        values ('${GOV_ORG}', '${MENSAGEM}', '${CONVERSA}', '${GOV_AGENT_A}')
        on conflict do nothing;
    `);
  });

  it("cada um vê só as suas favoritas, e a sessão não escreve", () => {
    const q = `select count(*) from public.mensagens_favoritas where message_id = '${MENSAGEM}';`;
    expect(countAs(GOV_AGENT_A, q)).toBe(1);
    expect(countAs(GOV_AGENT_B, q)).toBe(0);
    let linhas = 0;
    try {
      linhas = writeCountAs(
        GOV_AGENT_B,
        `insert into public.mensagens_favoritas (organization_id, message_id, conversation_id, user_id)
           values ('${GOV_ORG}', '${MENSAGEM}', '${CONVERSA}', '${GOV_AGENT_B}')`,
      );
    } catch (err) {
      expect(String((err as { stderr?: string }).stderr ?? err)).toMatch(/permission denied/);
    }
    expect(linhas).toBe(0);
  });

  it("bloqueio manual: vai para o Spam, não conta não lida nem espera, e a categoria volta", () => {
    sql(`update public.conversations set unread_count_for_assignee = 0, awaiting_since = null where id = '${CONVERSA}';`);
    bloquear("manual");
    expect(contato()).toBe("spam|fornecedor|true");
    chega();
    expect(conversa()).toBe("0|false|spam");
    desbloquear();
    expect(contato()).toBe("fornecedor|-|false");
    chega();
    expect(conversa()).toBe("1|true|fornecedor");
  });

  it("categoria escolhida durante o bloqueio espera o desbloqueio", () => {
    bloquear("manual");
    sql(`update public.contacts set contact_type = 'equipe' where id = '${CONTATO}';`);
    expect(contato()).toBe("spam|equipe|true");
    desbloquear();
    expect(contato()).toBe("equipe|-|false");
  });

  it("PARAR do cliente não muda a categoria e continua contando", () => {
    sql(`update public.conversations set unread_count_for_assignee = 0 where id = '${CONVERSA}';`);
    bloquear("stop_keyword");
    expect(contato()).toBe("equipe|-|true");
    chega();
    expect(conversa()).toMatch(/^1\|/);
    desbloquear();
  });

  it("PARAR sobre o bloqueio manual mantém a categoria lembrada até o desbloqueio", () => {
    bloquear("manual");
    bloquear("stop_keyword");
    expect(contato()).toBe("spam|equipe|true");
    desbloquear();
    expect(contato()).toBe("equipe|-|false");
  });
});
