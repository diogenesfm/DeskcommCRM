-- manifest: **Follow-up com 6 mensagens e por responsável.** `followup_sequencias` e `followup_sequencia_mensagens` guardam as mensagens de retomada preparadas para uma conversa, cada uma com o dia certo; quem envia é uma pessoa, uma a uma. `fn_encerrar_followups` cancela o que falta quando o cliente responde, compra, agenda, é bloqueado ou entra em um fluxo automático. `followup_de_anuncios_config` ganha os prazos, os textos fixos, a escrita pela IA e o "preparar sozinho" (os dois desligados). Só o `service_role` lê e escreve; anonimizar o contato apaga os textos. Desenho: docs/specs/followup-com-sequencia.md.

alter table public.followup_de_anuncios_config
  add column if not exists sequencia_horas integer[] not null default '{24,48,72,168,720,1440}',
  add column if not exists sequencia_textos text[] not null default '{}',
  add column if not exists sequencia_com_ia boolean not null default false,
  add column if not exists preparar_sozinho boolean not null default false;
do $$
begin
  alter table public.followup_de_anuncios_config drop constraint if exists followup_config_sequencia_check;
  alter table public.followup_de_anuncios_config add constraint followup_config_sequencia_check
    check (
      cardinality(sequencia_horas) between 1 and 6
      and array_position(sequencia_horas, null) is null
      and 1 <= all (sequencia_horas) and 8760 >= all (sequencia_horas)
      and cardinality(sequencia_textos) <= 6
      and array_position(sequencia_textos, null) is null
    );
end
$$;

create table if not exists public.followup_sequencias (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations(id) on delete cascade,
  conversation_id   uuid not null references public.conversations(id) on delete cascade,
  contact_id        uuid not null,
  status            text not null default 'ativa' check (status in ('ativa', 'concluida', 'cancelada')),
  motivo            text check (motivo in ('cliente_respondeu', 'venda', 'agendou', 'encerrado', 'contato_bloqueado', 'fluxo_automatico', 'pessoa', 'escrita_recusada', 'contato_anonimizado')),
  origem            text not null default 'pessoa' check (origem in ('pessoa', 'sozinho')),
  escrita           text not null check (escrita in ('ia', 'textos')),
  playbook_versao   integer,
  criada_por        uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  encerrada_em      timestamptz,
  unique (organization_id, id),
  foreign key (organization_id, contact_id)
    references public.contacts (organization_id, id) on delete cascade
);
create unique index if not exists followup_sequencias_uma_ativa
  on public.followup_sequencias (conversation_id) where status = 'ativa';
create index if not exists idx_followup_sequencias_org
  on public.followup_sequencias (organization_id, created_at desc);
create index if not exists idx_followup_sequencias_contato
  on public.followup_sequencias (organization_id, contact_id);

create table if not exists public.followup_sequencia_mensagens (
  -- O mesmo id vira o da linha em `messages`: dois cliques em Enviar são um envio só.
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations(id) on delete cascade,
  sequencia_id      uuid not null,
  contact_id        uuid not null,
  ordem             smallint not null check (ordem between 1 and 6),
  apos_horas        integer not null check (apos_horas between 1 and 8760),
  vence_em          timestamptz not null,
  texto             text not null check (length(texto) between 1 and 4096),
  status            text not null default 'pendente' check (status in ('pendente', 'enviando', 'enviada', 'pulada', 'cancelada')),
  enviada_em        timestamptz,
  enviada_por       uuid references auth.users(id) on delete set null,
  updated_at        timestamptz not null default now(),
  unique (sequencia_id, ordem),
  foreign key (organization_id, sequencia_id)
    references public.followup_sequencias (organization_id, id) on delete cascade,
  foreign key (organization_id, contact_id)
    references public.contacts (organization_id, id) on delete cascade
);
create index if not exists idx_followup_sequencia_mensagens_pendentes
  on public.followup_sequencia_mensagens (organization_id, vence_em) where status in ('pendente', 'enviando');
create index if not exists idx_followup_sequencia_mensagens_sequencia
  on public.followup_sequencia_mensagens (organization_id, sequencia_id);
create index if not exists idx_followup_sequencia_mensagens_contato
  on public.followup_sequencia_mensagens (organization_id, contact_id);

-- Livro do servidor: as rotas conferem papel e visibilidade antes de ler.
alter table public.followup_sequencias enable row level security;
alter table public.followup_sequencia_mensagens enable row level security;
revoke all on table public.followup_sequencias from public, anon, authenticated;
revoke all on table public.followup_sequencia_mensagens from public, anon, authenticated;
grant all on table public.followup_sequencias to service_role;
grant all on table public.followup_sequencia_mensagens to service_role;

/*
  Cancela as sequências que perderam o motivo. Chamada pelo cron (todas da
  organização), ao abrir a lista e logo antes de cada envio (uma conversa).
  Devolve quantas encerrou.
*/
create or replace function public.fn_encerrar_followups(p_org uuid, p_conversa uuid default null)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_total integer;
begin
  with motivos as (
    select s.id,
           case
             when ct.is_anonymized or ct.is_blocked or ct.is_personal then 'contato_bloqueado'
             when c.last_inbound_at > s.created_at then 'cliente_respondeu'
             when st.situacao = 'fechou'
               or exists (select 1 from public.crm_leads l
                           where l.organization_id = s.organization_id and l.contact_id = s.contact_id
                             and l.status = 'won' and l.closed_at >= s.created_at) then 'venda'
             when st.situacao = 'agendou'
               or exists (select 1 from public.calendar_appointments a
                           where a.organization_id = s.organization_id and a.contact_id = s.contact_id
                             and a.cancelled_at is null and a.created_at >= s.created_at) then 'agendou'
             when st.situacao in ('nao_fechou', 'so_informacao') then 'encerrado'
             when exists (select 1 from public.followup_enrollments e
                           where e.organization_id = s.organization_id and e.contact_id = s.contact_id
                             and e.status in ('active', 'waiting_reply', 'paused_handoff')) then 'fluxo_automatico'
           end as motivo
      from public.followup_sequencias s
      join public.conversations c on c.id = s.conversation_id
      join public.contacts ct on ct.id = s.contact_id
      left join public.situacoes_dos_contatos st
        on st.organization_id = s.organization_id and st.contact_id = s.contact_id
     where s.organization_id = p_org
       and s.status = 'ativa'
       and (p_conversa is null or s.conversation_id = p_conversa)
  ), encerradas as (
    update public.followup_sequencias s
       set status = 'cancelada', motivo = m.motivo, encerrada_em = now()
      from motivos m
     where s.id = m.id and m.motivo is not null and s.status = 'ativa'
    returning s.id
  ), mensagens as (
    update public.followup_sequencia_mensagens g
       set status = 'cancelada', updated_at = now()
      from encerradas e
     where g.sequencia_id = e.id and g.status = 'pendente'
    returning g.id
  )
  select count(*)::integer into v_total from encerradas;
  return v_total;
end
$$;
revoke all on function public.fn_encerrar_followups(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_encerrar_followups(uuid, uuid) to service_role;

-- LGPD: anonimizar o contato apaga os textos escritos para ele e cancela o que falta.
create or replace function public.fn_followup_sequencias_contato_anonimizado()
  returns trigger
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $$
begin
  update public.followup_sequencia_mensagens
     set texto = '[redigido]',
         status = case when status in ('pendente', 'enviando') then 'cancelada' else status end,
         updated_at = now()
   where organization_id = new.organization_id
     and contact_id = new.id;
  update public.followup_sequencias
     set status = 'cancelada', motivo = 'contato_anonimizado', encerrada_em = now()
   where organization_id = new.organization_id
     and contact_id = new.id
     and status = 'ativa';
  return new;
end$$;
revoke all on function public.fn_followup_sequencias_contato_anonimizado() from public, anon, authenticated;

/*
  Anonimizar o contato enquanto a IA escreve: sem esta trava, os textos entrariam
  depois da redação. O `for share` espera a anonimização em curso; a que vier
  depois espera esta gravação e redige o que ela deixou.
*/
create or replace function public.fn_followup_mensagem_contato_apto()
  returns trigger
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $$
begin
  perform 1 from public.contacts
   where organization_id = new.organization_id and id = new.contact_id
     and not is_anonymized and not is_blocked and not is_personal
     for share;
  if not found then
    raise exception 'followup_contato_fora' using errcode = '23514';
  end if;
  return new;
end$$;
revoke all on function public.fn_followup_mensagem_contato_apto() from public, anon, authenticated;

drop trigger if exists trg_followup_mensagem_contato_apto on public.followup_sequencia_mensagens;
create trigger trg_followup_mensagem_contato_apto
  before insert on public.followup_sequencia_mensagens
  for each row execute function public.fn_followup_mensagem_contato_apto();

drop trigger if exists trg_contacts_anonimizado_followup_sequencias on public.contacts;
create trigger trg_contacts_anonimizado_followup_sequencias
  after update of is_anonymized on public.contacts
  for each row
  when (new.is_anonymized is true and old.is_anonymized is distinct from true)
  execute function public.fn_followup_sequencias_contato_anonimizado();

-- A trava do código de verificação (9644) alcança as tabelas novas.
do $f$ begin perform public.fn_aplicar_trava_de_mfa(); end $f$;

notify pgrst, 'reload schema';
