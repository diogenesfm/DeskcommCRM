-- 9650 — favoritar mensagem e bloquear número (docs/specs/acoes-da-mensagem.md).
-- manifest: **Favoritar mensagem e bloquear número.** `mensagens_favoritas` guarda as estrelas de cada pessoa (leitura só da própria linha, escrita só pelo `service_role`). `contacts.blocked_from_type` lembra a categoria de antes do bloqueio manual (`blocked_reason = 'manual'`): um gatilho leva o contato para o Spam ao bloquear e devolve a categoria ao desbloquear, por qualquer caminho. `fn_mark_conversation_message` deixa de contar não lida e espera para número bloqueado pela equipe; o PARAR do cliente segue como era.

-- O bloqueio manual leva o contato para o Spam e lembra a categoria de antes. No
-- banco, e não na rota: vale para todo caminho que desbloqueia ou muda a categoria.
create or replace function public.fn_contato_bloqueio_manual()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if not new.is_blocked then
    if new.blocked_from_type is not null then
      -- Trocar a categoria no mesmo comando vence a lembrada.
      if new.contact_type is not distinct from old.contact_type then
        new.contact_type := new.blocked_from_type;
      end if;
      new.blocked_from_type := null;
    end if;
  elsif new.blocked_reason = 'manual' and not old.is_blocked then
    new.blocked_from_type := new.contact_type;
    new.contact_type := 'spam';
  elsif new.blocked_from_type is not null
    and new.contact_type is distinct from old.contact_type then
    -- Categoria escolhida durante o bloqueio: vale quando desbloquear.
    new.blocked_from_type := new.contact_type;
    new.contact_type := 'spam';
  end if;
  return new;
end;
$$;
revoke all on function public.fn_contato_bloqueio_manual() from public, anon, authenticated;

-- A função da 0681, com uma diferença: mensagem de número bloqueado pela equipe
-- não conta como não lida nem abre espera.
create or replace function public.fn_mark_conversation_message(p_conv uuid,p_direction text,p_preview text,p_at timestamptz)
returns void language plpgsql security definer set search_path=public as $$
declare c public.conversations; pre_contact uuid; v_bloqueado boolean;
begin
 select * into c from public.conversations where id=p_conv;
 if not found then return; end if;
 pre_contact:=c.contact_id;
 perform public.fn_service_lock(c.organization_id,c.contact_id);
 -- ORDEM UNICA (issue #2884): o CONTATO antes da CONVERSA. O gatilho do
 -- contato (trg_contato_atualiza_trava_nas_conversas, 0645) e AFTER UPDATE:
 -- ele trava o contato no proprio UPDATE e so entao toca as conversas. Travar
 -- a conversa antes do contato (a forma da 0267) fechava o ciclo AB-BA com a
 -- passagem para humano e derrubava uma das transacoes com 40P01. Travar o
 -- contato aqui, no mesmo modo `for no key update` que o UPDATE do gatilho
 -- usa, poe as duas no MESMO sentido.
 select is_blocked and blocked_reason='manual' into v_bloqueado from public.contacts
   where id=pre_contact and organization_id=c.organization_id
   for no key update;
 select * into c from public.conversations where id=p_conv for no key update;
 if c.contact_id is distinct from pre_contact then raise exception 'service_contact_changed' using errcode='40001'; end if;
 if p_direction='inbound' and p_at<=c.service_closed_at then return; end if;
 update public.conversations set
  last_message_at=greatest(last_message_at,p_at),
  last_message_preview=case when last_message_at is null or p_at>=last_message_at then p_preview else last_message_preview end,
  last_inbound_at=case when p_direction='inbound' then greatest(last_inbound_at,p_at) else last_inbound_at end,
  last_outbound_at=case when p_direction='outbound' then greatest(last_outbound_at,p_at) else last_outbound_at end,
  -- Bloqueado pela equipe (9650): a mensagem fica gravada, mas não conta como
  -- não lida nem abre espera.
  unread_count_for_assignee=case when p_direction='inbound' and v_bloqueado then unread_count_for_assignee when p_direction='inbound' then unread_count_for_assignee+1 when p_direction='outbound' then 0 else unread_count_for_assignee end,
  -- A régua da Fila (issue #990). Os três ramos do inbound, na ordem:
  --   1. mensagem ATRASADA (escrita antes da última resposta) — já respondida,
  --      não é espera: mantém o que havia;
  --   2. a espera guardada é de uma mensagem SEM RESPOSTA deste atendimento —
  --      o cliente insistiu: fica o começo da espera, o mais ANTIGO dos dois;
  --   3. não havia espera (tudo respondido) ou ela é de um atendimento já
  --      encerrado: a espera de agora começa nesta mensagem.
  -- E o outbound: resposta anterior à espera guardada não a responde (fora de
  -- ordem, mantém); qualquer outra responde tudo até aqui, e a coluna volta ao
  -- last_inbound_at — "não há mensagem sem resposta".
  awaiting_since=case
    when p_direction='inbound' and v_bloqueado then c.awaiting_since
    when p_direction='inbound' then
      case
        when p_at<=coalesce(c.last_outbound_at,'-infinity'::timestamptz) then
          coalesce(c.awaiting_since,greatest(coalesce(c.last_inbound_at,'-infinity'::timestamptz),p_at))
        when c.awaiting_since>coalesce(c.last_outbound_at,'-infinity'::timestamptz)
         and c.awaiting_since>coalesce(c.service_closed_at,'-infinity'::timestamptz) then
          least(c.awaiting_since,p_at)
        else p_at
      end
    else
      case
        when c.awaiting_since is not null and p_at<c.awaiting_since then c.awaiting_since
        else c.last_inbound_at
      end
  end
 where id=p_conv and organization_id=c.organization_id;
 update public.contacts set last_activity_at=greatest(last_activity_at,p_at)
 where id=c.contact_id and organization_id=c.organization_id;
end; $$;
revoke execute on function public.fn_mark_conversation_message(uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.fn_mark_conversation_message(uuid,text,text,timestamptz) to service_role;

-- A função da 0397, com o motivo certo quando quem bloqueou foi a equipe.
create or replace function public.fn_contato_encerra_roteiro_com_humano_ou_opt_out()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_motivo text;
begin
  if new.is_blocked = true and coalesce(old.is_blocked, false) = false then
    v_motivo := case when new.blocked_reason = 'manual' then 'bloqueado_pela_equipe' else 'opt_out' end;
  elsif new.force_human = true and coalesce(old.force_human, false) = false then
    v_motivo := 'humano_assumiu';
  else
    return new;
  end if;

  with encerrados as (
    update public.followup_enrollments
       set status = 'cancelled',
           cancel_reason = case v_motivo when 'opt_out' then 'Contato pediu para parar (opt-out)'
                                         when 'bloqueado_pela_equipe' then 'Número bloqueado pela equipe'
                                         else 'Humano assumiu o atendimento' end,
           completed_at = now(),
           updated_at = now()
     where organization_id = new.organization_id
       and contact_id = new.id
       and status = 'coletando'
    returning id, organization_id, current_node_id
  )
  insert into public.followup_enrollment_events
    (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
  select organization_id, id, current_node_id, 'roteiro_cancelado',
         jsonb_build_object('motivo', v_motivo), 'roteiro_cancelado:' || v_motivo
    from encerrados
  on conflict do nothing;
  return new;
end
$$;
revoke all on function public.fn_contato_encerra_roteiro_com_humano_ou_opt_out() from public, anon, authenticated;

create table if not exists public.mensagens_favoritas (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  message_id       uuid not null references public.messages(id) on delete cascade,
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  favorita_em      timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index if not exists idx_mensagens_favoritas_conversa
  on public.mensagens_favoritas (conversation_id, user_id, favorita_em desc);

alter table public.mensagens_favoritas enable row level security;

drop policy if exists mensagens_favoritas_select on public.mensagens_favoritas;
create policy mensagens_favoritas_select on public.mensagens_favoritas
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and user_id = auth.uid()
  );

revoke all on table public.mensagens_favoritas from public, anon, authenticated;
grant select on table public.mensagens_favoritas to authenticated;
grant all on table public.mensagens_favoritas to service_role;

comment on table public.mensagens_favoritas is
  'Mensagens que cada pessoa marcou com estrela, só no CRM. Escrita pela rota /messages/[id]/favorita.';

alter table public.contacts add column if not exists blocked_from_type text;
comment on column public.contacts.blocked_from_type is
  'Categoria do contato antes do bloqueio manual (blocked_reason = manual), devolvida ao desbloquear. Mantida por fn_contato_bloqueio_manual.';

drop trigger if exists trg_contato_bloqueio_manual on public.contacts;
create trigger trg_contato_bloqueio_manual
  before update of is_blocked, blocked_reason, contact_type on public.contacts
  for each row execute function public.fn_contato_bloqueio_manual();

-- Sem `of contact_type`: o gatilho acima muda a categoria em comandos que não a
-- citam, e `update of` olha só as colunas citadas.
drop trigger if exists trg_contato_propaga_categoria on public.contacts;
create trigger trg_contato_propaga_categoria
  after update on public.contacts
  for each row
  when (old.contact_type is distinct from new.contact_type)
  execute function public.fn_contato_propaga_categoria();

notify pgrst, 'reload schema';
