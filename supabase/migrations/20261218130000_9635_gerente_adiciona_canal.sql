-- manifest: **Gerente adiciona canal.** `fn_reserve_channel_connection` (reserva de conexão nova, a mesma da 9036) deixa de exigir Administrador: passa também o Gerente que tem "Adicionar canal" na grade de permissões (`canais.adicionar`, migration 9634). `fn_pode_adicionar_canal(org)` lê a exceção da pessoa, depois o padrão do cargo, e na falta dos dois o padrão de fábrica (Gerente: Gerencia). Somente leitura e Atendente nunca passam: o teto deles é "Não acessa". O corpo da reserva é o da 9036 com só a linha do cargo trocada. Desenho: docs/specs/permissoes-por-cargo.md. Gates: tests/invariants/permissoes-por-cargo.test.ts.

create or replace function public.fn_pode_adicionar_canal(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  -- coalesce(..., false): sem cargo na empresa, fn_user_role_in_org é null e o
  -- resultado não pode ser null (o "not (... or null)" da reserva não recusaria).
  select coalesce(
     auth.uid() is not null
     and public.fn_user_role_in_org(p_org) = 'manager'
     and coalesce(
           (select p.nivel from public.permissoes_da_pessoa p
             where p.organization_id = p_org and p.user_id = auth.uid() and p.recurso = 'canais.adicionar'),
           (select c.nivel from public.permissoes_do_cargo c
             where c.organization_id = p_org and c.cargo = 'manager' and c.recurso = 'canais.adicionar'),
           'gerenciar'
         ) = 'gerenciar',
     false);
$$;
revoke all on function public.fn_pode_adicionar_canal(uuid) from public, anon;
grant execute on function public.fn_pode_adicionar_canal(uuid) to authenticated;

create or replace function public.fn_reserve_channel_connection(p_org uuid,p_key uuid,p_hash text,p_display_name text default null,p_onboarding boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare receipt public.channel_connection_requests; channel public.channel_sessions; token uuid:=gen_random_uuid();
begin
 if auth.uid() is null or not coalesce(public.fn_role_at_least(p_org,'admin') or public.fn_pode_adicionar_canal(p_org), false)
   or not public.fn_support_write_allowed(p_org)
 then raise exception 'connection_forbidden' using errcode='42501';end if;
 if not public.fn_session_mfa_proven() then raise exception 'connection_mfa_required' using errcode='42501';end if;
 if p_key is null or p_hash is null or length(p_hash)<>64 or length(coalesce(p_display_name,''))>100 then
  raise exception 'connection_invalid_request' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text,2281));
 delete from public.channel_connection_requests where organization_id=p_org and idempotency_key=p_key
  and state='succeeded' and updated_at<now()-interval '24 hours';
 select * into receipt from public.channel_connection_requests where organization_id=p_org and idempotency_key=p_key for update;
 if found then
  if receipt.request_hash<>p_hash then raise exception 'idempotency_conflict' using errcode='22023';end if;
  if receipt.state='succeeded' then
   select * into channel from public.channel_sessions where organization_id=p_org and id=receipt.channel_session_id;
   return jsonb_build_object('replay',true,'channel',to_jsonb(channel),'receipt_id',receipt.id);
  end if;
  if receipt.state='processing' and receipt.lease_until>now() then
   raise exception 'connection_in_progress' using errcode='55P03';end if;
  select * into channel from public.channel_sessions where organization_id=p_org and id=receipt.channel_session_id for update;
  if not found then raise exception 'connection_reservation_missing' using errcode='P0002';end if;
 else
  if p_onboarding then
   select * into channel from public.channel_sessions where organization_id=p_org and provider='waha'
    and (metadata->>'onboarding'='true' or waha_session_name='org_'||left(p_org::text,8))
    order by created_at limit 1 for update;
  end if;
  if channel.id is null then
   insert into public.channel_sessions(organization_id,waha_session_name,display_name,engine,webhook_path_token,
     webhook_secret_encrypted,status,last_status_change_at,consecutive_health_fails,daily_message_limit,metadata)
   values(p_org,'org_'||left(replace(p_org::text,'-',''),8)||'_'||replace(gen_random_uuid()::text,'-',''),p_display_name,'NOWEB',
     replace(gen_random_uuid()::text,'-',''),'\x00'::bytea,'STARTING',now(),0,250,
     '{"ai_gate":"allowlist","ai_gate_mode":"pre_go_live","ai_test_phone_numbers":[]}'::jsonb
     || case when p_onboarding then '{"onboarding":true}'::jsonb else '{}'::jsonb end) returning * into channel;
  end if;
  if exists(select 1 from public.channel_connection_requests where organization_id=p_org and channel_session_id=channel.id
    and (state='processing' and lease_until>now())) then raise exception 'connection_in_progress' using errcode='55P03';end if;
  insert into public.channel_connection_requests(organization_id,idempotency_key,request_hash,channel_session_id)
   values(p_org,p_key,p_hash,channel.id) returning * into receipt;
 end if;
 if exists(select 1 from public.channel_connection_requests where organization_id=p_org and channel_session_id=channel.id
   and id<>receipt.id and (state='processing' and lease_until>now())) then raise exception 'connection_in_progress' using errcode='55P03';end if;
 update public.channel_connection_requests set state='processing',lease_token=token,lease_until=now()+interval '5 minutes',
  remote_created=false,updated_at=now() where organization_id=p_org and id=receipt.id;
 -- 9036: reviver a linha morta e sem número volta a ocupar a vaga do plano.
 perform public.fn_vaga_ao_reviver_canal(p_org,channel.id);
 update public.channel_sessions set status='STARTING',status_reason='connection_pending',last_status_change_at=now()
  where organization_id=p_org and id=channel.id returning * into channel;
 return jsonb_build_object('replay',false,'channel',to_jsonb(channel),'receipt_id',receipt.id,'lease_token',token);
end;
$$;
revoke all on function public.fn_reserve_channel_connection(uuid,uuid,text,text,boolean) from public,anon;
grant execute on function public.fn_reserve_channel_connection(uuid,uuid,text,text,boolean) to authenticated;

-- Troca de aparelho (revisão I3): quem pode adicionar canal abre o QR e, por
-- 15 minutos, a trava do número aceita OUTRO aparelho nesta conexão
-- (lib/permissoes/exigir.ts grava; lib/channels/numero-da-reconexao.ts lê).
alter table public.channel_sessions add column if not exists troca_de_numero_liberada_ate timestamptz;
comment on column public.channel_sessions.troca_de_numero_liberada_ate is
  'Até quando a reconexão aceita outro número nesta conexão (aberta por quem pode adicionar canal).';
