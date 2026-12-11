-- manifest: **Follow-up de anúncios e auditoria do atendimento.** `situacoes_dos_contatos` (em que ponto está cada contato: em andamento, orçamento enviado, agendou, fechou, não fechou ou só pediu informação, com valor do orçamento, valor da venda, data da consulta e quem marcou), `followup_de_anuncios_config` (dias para sair da lista, horas para retomar, texto de retomada, leitura automática, mover no funil e auditoria semanal), `auditorias_de_atendimento` (nota de 0 a 10 por conversa e semana, achados e próxima mensagem sugerida) e `sugestoes_de_melhoria`. Leitura para gestor e admin da organização; escrita só pelo `service_role` (rotas de `app/api/v1/followup-de-anuncios`, o consumidor da leitura da conversa e o cron da auditoria). Tira `message.outbound`, `message.sending` e `message.sent` da lista de registro (`fn_event_log_e_registro`), porque o consumidor da leitura da conversa passa a lê-los. Desenho: docs/specs/followup-de-anuncios.md.

create table if not exists public.situacoes_dos_contatos (
  organization_id      uuid not null references public.organizations(id) on delete cascade,
  contact_id           uuid not null,
  situacao             text not null default 'em_andamento'
    check (situacao in ('em_andamento', 'orcamento_enviado', 'agendou', 'fechou', 'nao_fechou', 'so_informacao')),
  orcamento_cents      bigint check (orcamento_cents is null or orcamento_cents >= 0),
  orcamento_texto      text check (orcamento_texto is null or length(orcamento_texto) <= 120),
  venda_cents          bigint check (venda_cents is null or venda_cents >= 0),
  consulta_em          timestamptz,
  agendou_em           timestamptz,
  fechou_em            timestamptz,
  marcado_por          text not null default 'leitura' check (marcado_por in ('leitura', 'pessoa')),
  marcado_por_user_id  uuid references auth.users(id) on delete set null,
  message_id           uuid references public.messages(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  primary key (organization_id, contact_id),
  foreign key (organization_id, contact_id)
    references public.contacts (organization_id, id) on delete cascade
);

create index if not exists idx_situacoes_dos_contatos_situacao
  on public.situacoes_dos_contatos (organization_id, situacao, updated_at desc);

create table if not exists public.followup_de_anuncios_config (
  organization_id     uuid primary key references public.organizations(id) on delete cascade,
  dias_para_sair      smallint not null default 15 check (dias_para_sair between 1 and 120),
  horas_para_retomar  smallint not null default 20 check (horas_para_retomar between 1 and 720),
  texto_de_retomada   text check (texto_de_retomada is null or length(texto_de_retomada) <= 1000),
  leitura_automatica  boolean not null default true,
  mover_no_funil      boolean not null default false,
  auditoria_ativa     boolean not null default false,
  auditoria_dia       smallint not null default 1 check (auditoria_dia between 1 and 7),
  auditoria_origens   text not null default 'anuncios' check (auditoria_origens in ('anuncios', 'todos')),
  ultima_auditoria    date,
  tz                  text not null default 'America/Sao_Paulo' check (length(tz) between 1 and 64),
  configurado_por     uuid references auth.users(id) on delete set null,
  updated_at          timestamptz not null default now()
);

create table if not exists public.auditorias_de_atendimento (
  id                          uuid primary key default gen_random_uuid(),
  organization_id             uuid not null references public.organizations(id) on delete cascade,
  conversation_id             uuid not null references public.conversations(id) on delete cascade,
  contact_id                  uuid references public.contacts(id) on delete set null,
  atendente_user_id           uuid references auth.users(id) on delete set null,
  semana                      date not null,
  nota                        smallint not null check (nota between 0 and 10),
  primeira_resposta_segundos  integer check (primeira_resposta_segundos is null or primeira_resposta_segundos >= 0),
  achados                     jsonb not null default '[]'::jsonb
    check (jsonb_typeof(achados) = 'array' and jsonb_array_length(achados) <= 6),
  resumo                      text check (resumo is null or length(resumo) <= 1000),
  proxima_mensagem            text check (proxima_mensagem is null or length(proxima_mensagem) <= 1000),
  created_at                  timestamptz not null default now(),
  unique (organization_id, conversation_id, semana)
);

create index if not exists idx_auditorias_de_atendimento_semana
  on public.auditorias_de_atendimento (organization_id, semana desc);

create table if not exists public.sugestoes_de_melhoria (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  semana           date not null,
  titulo           text not null check (length(titulo) between 1 and 160),
  texto            text not null check (length(texto) between 1 and 1200),
  status           text not null default 'nova' check (status in ('nova', 'feita', 'descartada')),
  atualizado_por   uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists idx_sugestoes_de_melhoria_semana
  on public.sugestoes_de_melhoria (organization_id, semana desc);

alter table public.situacoes_dos_contatos enable row level security;
alter table public.followup_de_anuncios_config enable row level security;
alter table public.auditorias_de_atendimento enable row level security;
alter table public.sugestoes_de_melhoria enable row level security;

drop policy if exists situacoes_dos_contatos_select on public.situacoes_dos_contatos;
create policy situacoes_dos_contatos_select on public.situacoes_dos_contatos
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) in ('manager', 'admin')
  );

drop policy if exists followup_de_anuncios_config_select on public.followup_de_anuncios_config;
create policy followup_de_anuncios_config_select on public.followup_de_anuncios_config
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) in ('manager', 'admin')
  );

drop policy if exists auditorias_de_atendimento_select on public.auditorias_de_atendimento;
create policy auditorias_de_atendimento_select on public.auditorias_de_atendimento
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) in ('manager', 'admin')
  );

drop policy if exists sugestoes_de_melhoria_select on public.sugestoes_de_melhoria;
create policy sugestoes_de_melhoria_select on public.sugestoes_de_melhoria
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) in ('manager', 'admin')
  );

revoke all on table public.situacoes_dos_contatos from public, anon, authenticated;
revoke all on table public.followup_de_anuncios_config from public, anon, authenticated;
revoke all on table public.auditorias_de_atendimento from public, anon, authenticated;
revoke all on table public.sugestoes_de_melhoria from public, anon, authenticated;
grant select on table public.situacoes_dos_contatos to authenticated;
grant select on table public.followup_de_anuncios_config to authenticated;
grant select on table public.auditorias_de_atendimento to authenticated;
grant select on table public.sugestoes_de_melhoria to authenticated;
grant all on table public.situacoes_dos_contatos to service_role;
grant all on table public.followup_de_anuncios_config to service_role;
grant all on table public.auditorias_de_atendimento to service_role;
grant all on table public.sugestoes_de_melhoria to service_role;

-- ---- a mensagem da equipe ganha consumidor (migration 9520) ----
--
-- `message.outbound`, `message.sending` e `message.sent` eram REGISTRO
-- (nasciam `done`). O consumidor `lib/followup-de-anuncios/leitura.handler.ts`
-- lê a mensagem de texto da equipe e marca orçamento enviado, agendou ou
-- fechou em `situacoes_dos_contatos`. Esta migration reescreve a lista SEM os
-- três, como a 9383 e a 9514 fizeram; o baseline espelha a mesma lista.
-- Sem backfill: as linhas antigas nasceram `done` e continuam assim.
-- O histórico importado e a reação não emitem evento (0684, 0760), então o
-- passado não é relido. CUSTO: cada mensagem enviada passa a acordar o dreno
-- uma vez; o consumidor descarta na hora o que não é texto da equipe ou é de
-- organização com a leitura desligada.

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
    -- mensagem ('message.failed' saiu aqui na 0417; 'message.outbound',
    -- 'message.sending' e 'message.sent' saíram na 9520: ganharam consumidor)
    -- LGPD
    'lgpd.export_delivered',
    'lgpd.export_generated',
    'lgpd.redact_applied',
    'lgpd.redact_failed'
  ]::text[]);
$$;

-- Mesma ACL de `fn_log_event` (migration 0034): função pura de leitura, útil no
-- SQL editor de uma instalação, e nunca alcançável pela anon key.
revoke all on function public.fn_event_log_e_registro(text) from public, anon;
grant execute on function public.fn_event_log_e_registro(text) to authenticated, service_role;
