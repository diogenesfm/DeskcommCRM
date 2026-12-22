-- manifest: **Desempenho do atendimento no horário comercial.** `fn_desempenho_do_atendimento` (SECURITY INVOKER, a RLS recorta) devolve as falas das conversas de clientes no período, as conversas abertas à espera de resposta, a conversão dos novos contatos e as tarefas com prazo; só instantes e quem falou, nenhum texto. O tempo no expediente é contado em `lib/horario-comercial`, a única régua. `crm_tasks.concluida_em` guarda quando a tarefa foi concluída, carimbada pelo gatilho `trg_crm_tasks_concluida_em`. Reaplicável.

alter table public.crm_tasks add column if not exists concluida_em timestamptz;

comment on column public.crm_tasks.concluida_em is
  'Quando a tarefa passou a concluída. Escrita só pelo gatilho trg_crm_tasks_concluida_em. Nula em tarefa concluída antes da migration 9643: a leitura usa updated_at.';

create or replace function public.fn_crm_tasks_concluida_em()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.status is distinct from 'done' then
    new.concluida_em := null;
  elsif tg_op = 'INSERT' or old.status is distinct from 'done' then
    new.concluida_em := now();
  else
    new.concluida_em := old.concluida_em;
  end if;
  return new;
end;
$$;

revoke all on function public.fn_crm_tasks_concluida_em() from public, anon, authenticated;

drop trigger if exists trg_crm_tasks_concluida_em on public.crm_tasks;
create trigger trg_crm_tasks_concluida_em
  before insert or update on public.crm_tasks
  for each row execute function public.fn_crm_tasks_concluida_em();

create or replace function public.fn_desempenho_do_atendimento(
  p_org uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_owner uuid default null
) returns jsonb
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_conversas jsonb;
  v_pendentes jsonb;
  v_conversao jsonb;
  v_tarefas jsonb;
  v_fuso text;
begin
  select coalesce((select o.timezone from public.organizations o
                    join pg_catalog.pg_timezone_names z on z.name = o.timezone
                   where o.id = p_org), 'America/Sao_Paulo')
    into v_fuso;

  -- As falas do período, com 7 dias de folga antes (para reconhecer o silêncio)
  -- e até agora (a resposta pode vir depois do fim do período).
  -- Automação, sistema, reação e envio que falhou não são fala de ninguém.
  select coalesce(jsonb_agg(jsonb_build_object('dono', x.dono, 'aberta', x.aberta, 'falas', x.falas)), '[]'::jsonb)
    into v_conversas
    from (
      select c.assigned_to_user_id as dono,
             c.status not in ('resolved', 'closed', 'archived') as aberta,
             f.falas
        from public.conversations c
        join public.contacts ct on ct.id = c.contact_id and ct.organization_id = c.organization_id
        cross join lateral (
          select jsonb_agg(jsonb_build_array(
                   floor(extract(epoch from m.sent_at) * 1000)::bigint,
                   case when m.direction = 'inbound' then 'c' when m.sent_via = 'ai' then 'i' else 'p' end,
                   m.sent_by_user_id) order by m.sent_at) as falas
            from public.messages m
           where m.conversation_id = c.id
             and m.sent_at >= p_from - interval '7 days'
             and m.type not in ('reaction', 'system')
             and (m.direction = 'inbound'
                  or (m.sent_via in ('user', 'crm', 'external_device', 'ai') and m.status <> 'failed'))
        ) f
       where c.organization_id = p_org
         and not c.is_group
         and c.last_message_at >= p_from
         and not ct.is_personal and not ct.is_blocked and not ct.is_anonymized
         and ct.contact_type = 'cliente'
         and f.falas is not null
    ) x;

  -- Abertas agora, com a última fala do cliente nos últimos 30 dias: só as falas
  -- dele depois da última resposta.
  select coalesce(jsonb_agg(jsonb_build_object('dono', x.dono, 'aberta', true, 'falas', x.falas)), '[]'::jsonb)
    into v_pendentes
    from (
      select c.assigned_to_user_id as dono, f.falas
        from public.conversations c
        join public.contacts ct on ct.id = c.contact_id and ct.organization_id = c.organization_id
        cross join lateral (
          select max(m.sent_at) as em
            from public.messages m
           where m.conversation_id = c.id
             and m.direction = 'outbound'
             and m.sent_via in ('user', 'crm', 'external_device', 'ai')
             and m.status <> 'failed'
             and m.type not in ('reaction', 'system')
        ) u
        cross join lateral (
          select jsonb_agg(jsonb_build_array(floor(extract(epoch from m.sent_at) * 1000)::bigint, 'c', null)
                           order by m.sent_at) as falas
            from public.messages m
           where m.conversation_id = c.id
             and m.direction = 'inbound'
             and m.type not in ('reaction', 'system')
             and m.sent_at > coalesce(u.em, '-infinity'::timestamptz)
        ) f
       where c.organization_id = p_org
         and not c.is_group
         and c.status not in ('resolved', 'closed', 'archived')
         and c.last_inbound_at >= now() - interval '30 days'
         and not ct.is_personal and not ct.is_blocked and not ct.is_anonymized
         and ct.contact_type = 'cliente'
         and (p_owner is null or c.assigned_to_user_id = p_owner)
         and f.falas is not null
    ) x;

  -- Novos contatos: a primeira fala do cliente com a empresa caiu no período.
  -- Cada passo é contado pelo que aconteceu depois dela, até agora.
  with novas as (
    select c.contact_id, min(m.sent_at) as em
      from public.conversations c
      join public.contacts ct on ct.id = c.contact_id and ct.organization_id = c.organization_id
      join public.messages m on m.conversation_id = c.id and m.direction = 'inbound'
                            and m.type not in ('reaction', 'system')
     where c.organization_id = p_org
       and not c.is_group
       and c.last_message_at >= p_from
       and not ct.is_personal and not ct.is_blocked and not ct.is_anonymized
       and ct.contact_type = 'cliente'
       -- Reabrir tira o responsável da conversa: quem respondeu nela também conta.
       and (p_owner is null or c.assigned_to_user_id = p_owner
            or exists (select 1 from public.messages mo
                        where mo.conversation_id = c.id and mo.sent_by_user_id = p_owner and mo.sent_at >= p_from))
       and m.sent_at >= p_from and m.sent_at < p_to
       and not exists (
         select 1
           from public.conversations c0
           join public.messages m0 on m0.conversation_id = c0.id
          where c0.organization_id = p_org
            and c0.contact_id = c.contact_id
            and m0.sent_at < p_from
       )
     group by c.contact_id
  )
  select jsonb_build_object(
           'novos', count(*),
           'agendaram', count(*) filter (where
             exists (select 1 from public.calendar_appointments a
                      where a.organization_id = p_org and a.contact_id = n.contact_id
                        and a.created_at >= n.em and a.cancelled_at is null)
             or s.agendou_em >= n.em),
           'com_proposta', count(*) filter (where
             exists (select 1 from public.crm_proposals p
                      where p.organization_id = p_org and p.contact_id = n.contact_id and p.sent_at >= n.em)
             or s.orcamento_cents is not null or s.orcamento_texto is not null
             or s.situacao = 'orcamento_enviado'),
           'compraram', count(*) filter (where
             exists (select 1 from public.crm_leads l
                      where l.organization_id = p_org and l.contact_id = n.contact_id
                        and l.status = 'won' and l.closed_at >= n.em)
             or s.fechou_em >= n.em))
    into v_conversao
    from novas n
    left join public.situacoes_dos_contatos s
      on s.organization_id = p_org and s.contact_id = n.contact_id;

  -- Tarefas com prazo no período e já vencido. O prazo é o DIA, no fuso da empresa.
  select jsonb_build_object(
           'com_prazo', count(*),
           'no_prazo', count(*) filter (where t.status = 'done'
             and (coalesce(t.concluida_em, t.updated_at) at time zone v_fuso)::date
                 <= (t.due_date at time zone v_fuso)::date),
           'em_atraso', count(*) filter (where t.status <> 'done'))
    into v_tarefas
    from public.crm_tasks t
   where t.organization_id = p_org
     and t.status <> 'cancelled'
     and t.due_date >= p_from and t.due_date < p_to
     and (t.status = 'done'
          or (t.due_date at time zone v_fuso)::date < (now() at time zone v_fuso)::date)
     and (p_owner is null or t.assigned_to = p_owner);

  return jsonb_build_object(
    'conversas', v_conversas,
    'pendentes', v_pendentes,
    'conversao', v_conversao,
    'tarefas', v_tarefas);
end;
$$;

comment on function public.fn_desempenho_do_atendimento(uuid, timestamptz, timestamptz, uuid) is
  'Dados do painel Atendimento da tela Desempenho: instantes e autor das falas (sem texto), conversão dos novos contatos e tarefas com prazo. SECURITY INVOKER: a RLS recorta organização e atendente.';

revoke all on function public.fn_desempenho_do_atendimento(uuid, timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.fn_desempenho_do_atendimento(uuid, timestamptz, timestamptz, uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
