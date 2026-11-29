-- manifest: **A mensagem que a pessoa escreveu com a conexão caída sai quando a conexão volta.** O envio grava `queued` com `queued_reason = channel_session_not_working` quando a conexão não está `WORKING`, e ninguém mandava de novo: o resgate do watchdog só cobre IA, automação e sistema, e o `recover-stuck-messages` só avisa na Central. A mudança de status da conexão já era emitida (`trg_channel_sessions_status_audit` → `channel_session.status_changed`), mas como REGISTRO (nascia `done`). Esta migration tira o tipo da lista de registro, como a 9383 fez com `lead.updated`, para o consumidor `lib/messaging/fila-ao-reconectar.handler.ts` pedir o reenvio desacelerado de cada mensagem da pessoa quando a conexão VOLTA. Sem backfill: as linhas antigas nasceram `done` e continuam legíveis assim; voltá-las a `pending` reenviaria recado velho.

-- ---- channel_session.status_changed ganha consumidor (migration 9514) ----
--
-- O DEFEITO (medido numa avaliação com um WAHA de mentira, 28/11/2026)
--
-- Três mensagens escritas pela pessoa com a conexão STOPPED ficaram `queued`
-- (certo: nada saiu). A conexão voltou a WORKING e, seis minutos depois,
-- nenhuma tinha saído — e não sairia: a fila da pessoa não tinha dono.
--
-- O CONSERTO
--
--   `fn_event_log_e_registro` é `create or replace`; a definição vigente é a
--   ÚLTIMA aplicada. Esta migration reescreve a lista SEM o tipo da conexão; as
--   anteriores (0239, 0417, 9212, 9383) ficam como estão. O baseline espelha a
--   mesma lista, e `tests/unit/evento-de-fato-nao-fica-pendente.test.ts`
--   cobra o par (tipo com consumidor fora da lista) e a igualdade.
--
-- QUEM CONSOME, E O QUE FAZ
--
--   `filaAoReconectarHandler` lê cada mudança de status. Só age quando
--   `to_status = 'WORKING'` e `from_status <> 'WORKING'`: aí pede
--   `message.throttled_resend_requested` para cada mensagem `queued` da
--   pessoa naquela conexão que esperava por ela. Quem envia é o consumidor do
--   reenvio desacelerado, com a trava por `updated_at`, a ordem da conversa e
--   o teto de tentativas. As outras mudanças de status viram `skipped`.
--
-- CUSTO: cada mudança de status da conexão passa a acordar o dreno uma vez —
-- poucas por dia numa instalação normal.
create or replace function public.fn_event_log_e_registro(p_event_type text)
returns boolean
language sql
immutable
set search_path to 'public', 'pg_temp'
as $$
  select p_event_type = any (array[
    -- IA e agente
    'ai.responded',
    'ai_agent.created',
    'ai_agent.published',
    'ai_agent.run_completed',
    'ai_agent.run_failed',
    'ai_agent.run_started',
    -- agente (harness) — o motor registra quando não há negócio para pendurar
    'agent.activity_unrouted',
    -- canal e conversa ('channel_session.status_changed' saiu na 9514: ganhou consumidor)
    'conversation.claimed',
    'conversation.closed',
    'conversation.transferred',
    'whatsapp.chat_id_not_recognized',
    'whatsapp.conversation_mark_failed',
    -- contato, lead, organização e plataforma
    -- ('lead.reopened' saiu na 0534 e 'lead.updated' na 9383: ganharam consumidor)
    'contact.anonymized',
    'contact.created',
    'contact.deleted',
    'contact.updated',
    'crm.activity_write_failed',
    'incident.resolved',
    'lead.bulk_assigned',
    'lead.bulk_deleted',
    'lead.bulk_tagged',
    'lead.risk_backlog_seeded',
    'org.updated',
    'tenant.onboarded',
    'tenant.reactivated',
    'tenant.suspended',
    'user.profile_updated',
    -- mensagem ('message.failed' saiu aqui na 0417: ele ganhou consumidor)
    'message.outbound',
    'message.sending',
    'message.sent',
    -- LGPD
    'lgpd.export_delivered',
    'lgpd.export_generated',
    'lgpd.redact_applied',
    'lgpd.redact_failed'
  ]::text[]);
$$;

-- Mesma ACL da 0239 (create or replace preserva os grants; repetir deixa o
-- arquivo autocontido para quem lê só esta migration).
revoke all on function public.fn_event_log_e_registro(text) from public, anon;
grant execute on function public.fn_event_log_e_registro(text) to authenticated, service_role;
