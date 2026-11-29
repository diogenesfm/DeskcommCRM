-- manifest: **Permissão por canal e canal privado (fatia 1, o banco).** `channel_sessions.is_private` e `channel_session_access` (pessoa ou setor; ver, responder, exportar). A conexão sem linha e não privada continua ABERTA, como sempre: atualizar não esconde nada de ninguém. Com linha, fica RESTRITA (admin, manager e viewer veem; o agent só com convite); privada, só quem tem convite vê, e o admin (a aplicação registra o acesso dele na auditoria). A regra mora em políticas RESTRITIVAS novas — `conversations` (todas as operações), `channel_sessions` (leitura), `messages` (saída só para quem pode responder) e as tabelas de conteúdo da conversa —, que se somam às permissivas sem reescrevê-las. As funções (`fn_canais_vedados`, `fn_canais_sem_resposta`, `fn_conversas_vedadas`, `fn_conversas_sem_resposta`) não recebem argumento de linha: uma avaliação por consulta. `fn_acesso_ao_canal` responde à aplicação; `fn_definir_acesso_ao_canal` é a única porta de escrita (só admin). Espelho no baseline em duas metades: funções antes da VARREDURA anon; coluna, tabela e políticas no fim. Gates: tests/invariants/permissao-por-canal.test.ts. Desenho: docs/specs/permissao-por-canal.md.

alter table public.channel_sessions
  add column if not exists is_private boolean not null default false;

-- ---- permissão por canal e canal privado: funções (migration 9515) ----
-- PRIMEIRA metade do espelho da 9515. Cria FUNÇÃO, então entra ANTES da
-- VARREDURA anon. As funções são plpgsql de propósito: o corpo não é validado
-- na criação, e `attendant_sector_members` e `channel_session_access` só nascem
-- mais abaixo no baseline. O porquê inteiro está em docs/specs/permissao-por-canal.md.
--
-- Os três estados de uma conexão:
--   aberta   — sem linha em channel_session_access e is_private = false: como sempre;
--   restrita — com alguma linha: admin, manager e viewer veem; o agent só com convite;
--   privada  — is_private = true: só quem tem convite vê, seja qual for o papel;
--              o admin vê também (a aplicação registra o acesso na auditoria).
-- As permissões somam (da pessoa ou do setor dela). Responder e exportar exigem ver.
--
-- Avaliadas UMA vez por consulta: não recebem argumento de linha, então o
-- planejador as resolve num InitPlan, como `fn_conversation_scope()`.

-- (organização, conexão) que quem chama NÃO pode ver.
create or replace function public.fn_canais_vedados()
returns table (organization_id uuid, channel_session_id uuid)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.fn_is_platform_admin() then
    return;
  end if;
  return query
    with papel as materialized (
      select o.organization_id as org, public.fn_user_role_in_org(o.organization_id) as role
        from public.fn_user_org_ids() as o(organization_id)
    ),
    meus_setores as materialized (
      select m.organization_id as org, m.sector_id
        from public.attendant_sector_members m
       where m.user_id = auth.uid()
    )
    select cs.organization_id, cs.id
      from public.channel_sessions cs
      join papel p on p.org = cs.organization_id
     where coalesce(p.role, '') <> 'admin'
       and (
         cs.is_private
         or exists (
           select 1 from public.channel_session_access a
            where a.organization_id = cs.organization_id and a.channel_session_id = cs.id
         )
       )
       and not (not cs.is_private and p.role in ('manager', 'viewer'))
       and not exists (
         select 1 from public.channel_session_access a
          where a.organization_id = cs.organization_id
            and a.channel_session_id = cs.id
            and a.can_view
            and (
              a.user_id = auth.uid()
              or exists (
                select 1 from meus_setores s
                 where s.org = a.organization_id and s.sector_id = a.sector_id
              )
            )
       );
end;
$$;

-- (organização, conexão) em que quem chama NÃO pode responder. Conexão aberta
-- nunca entra: ali vale a regra de sempre.
create or replace function public.fn_canais_sem_resposta()
returns table (organization_id uuid, channel_session_id uuid)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.fn_is_platform_admin() then
    return;
  end if;
  return query
    with papel as materialized (
      select o.organization_id as org, public.fn_user_role_in_org(o.organization_id) as role
        from public.fn_user_org_ids() as o(organization_id)
    ),
    meus_setores as materialized (
      select m.organization_id as org, m.sector_id
        from public.attendant_sector_members m
       where m.user_id = auth.uid()
    )
    select cs.organization_id, cs.id
      from public.channel_sessions cs
      join papel p on p.org = cs.organization_id
     where coalesce(p.role, '') <> 'admin'
       and (
         cs.is_private
         or exists (
           select 1 from public.channel_session_access a
            where a.organization_id = cs.organization_id and a.channel_session_id = cs.id
         )
       )
       and not (not cs.is_private and p.role = 'manager')
       and not exists (
         select 1 from public.channel_session_access a
          where a.organization_id = cs.organization_id
            and a.channel_session_id = cs.id
            and a.can_view and a.can_reply
            and (
              a.user_id = auth.uid()
              or exists (
                select 1 from meus_setores s
                 where s.org = a.organization_id and s.sector_id = a.sector_id
              )
            )
       );
end;
$$;

-- Ids das conversas das conexões vedadas: para as tabelas que só têm
-- `conversation_id`. Security definer: lê `conversations` sem a RLS dela (com a
-- RLS, as vedadas seriam justamente as que não aparecem).
create or replace function public.fn_conversas_vedadas()
returns setof uuid
language plpgsql stable security definer
set search_path = public
as $$
begin
  return query
    select c.id
      from public.conversations c
      join public.fn_canais_vedados() v
        on v.organization_id = c.organization_id and v.channel_session_id = c.channel_session_id;
end;
$$;

create or replace function public.fn_conversas_sem_resposta()
returns setof uuid
language plpgsql stable security definer
set search_path = public
as $$
begin
  return query
    select c.id
      from public.conversations c
      join public.fn_canais_sem_resposta() v
        on v.organization_id = c.organization_id and v.channel_session_id = c.channel_session_id;
end;
$$;

-- O que quem chama pode numa conexão, para a aplicação (a tela, o envio, a
-- exportação e a auditoria do admin). `via_admin`: o admin vendo uma conexão
-- privada para a qual não foi convidado — é esse acesso que vai para a auditoria.
-- `estado`: 'aberta' | 'restrita' | 'privada'. Conexão de outra organização ou
-- inexistente: zero linhas.
create or replace function public.fn_acesso_ao_canal(p_org uuid, p_canal uuid)
returns table (estado text, can_view boolean, can_reply boolean, can_export boolean, via_admin boolean)
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_privado boolean;
  v_tem_regra boolean;
  v_role text;
  v_ver boolean := false;
  v_responder boolean := false;
  v_exportar boolean := false;
  v_estado text;
begin
  if auth.uid() is null then
    return;
  end if;
  select cs.is_private into v_privado
    from public.channel_sessions cs
   where cs.organization_id = p_org and cs.id = p_canal;
  if not found then
    return;
  end if;
  v_role := public.fn_user_role_in_org(p_org);
  if v_role is null and not public.fn_is_platform_admin() then
    return;
  end if;
  v_tem_regra := exists (
    select 1 from public.channel_session_access a
     where a.organization_id = p_org and a.channel_session_id = p_canal
  );
  v_estado := case when v_privado then 'privada' when v_tem_regra then 'restrita' else 'aberta' end;

  select coalesce(bool_or(a.can_view), false),
         coalesce(bool_or(a.can_view and a.can_reply), false),
         coalesce(bool_or(a.can_view and a.can_export), false)
    into v_ver, v_responder, v_exportar
    from public.channel_session_access a
   where a.organization_id = p_org
     and a.channel_session_id = p_canal
     and (
       a.user_id = auth.uid()
       or exists (
         select 1 from public.attendant_sector_members m
          where m.organization_id = a.organization_id
            and m.sector_id = a.sector_id
            and m.user_id = auth.uid()
       )
     );

  if public.fn_is_platform_admin() or v_role = 'admin' then
    return query select v_estado, true, true, true, (v_privado and not v_ver);
  elsif v_estado = 'aberta' then
    -- A regra de sempre (papel, atribuição, fila) decide; aqui não há veto.
    return query select v_estado, true, v_role <> 'viewer', true, false;
  elsif v_estado = 'restrita' and v_role = 'manager' then
    return query select v_estado, true, true, v_exportar, false;
  elsif v_estado = 'restrita' and v_role = 'viewer' then
    return query select v_estado, true, false, v_exportar, false;
  else
    return query select v_estado, v_ver, v_responder, v_exportar, false;
  end if;
end;
$$;

-- Contatos que quem chama não pode ver: os que SÓ conversaram por conexões
-- vedadas a ele (o contato do WhatsApp pessoal do dono). Contato sem conversa,
-- ou com alguma conversa numa conexão que ele vê, continua visível. Sem
-- conexão vedada, devolve vazio sem ler conversa nenhuma.
create or replace function public.fn_contatos_vedados()
returns setof uuid
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.fn_canais_vedados()) then
    return;
  end if;
  return query
    with vedados as materialized (
      select v.organization_id, v.channel_session_id from public.fn_canais_vedados() v
    )
    select c.contact_id
      from public.conversations c
      join vedados v on v.organization_id = c.organization_id and v.channel_session_id = c.channel_session_id
     where c.contact_id is not null
    except
    select c2.contact_id
      from public.conversations c2
     where c2.contact_id is not null
       and c2.organization_id in (select distinct v.organization_id from vedados v)
       and not exists (
         select 1 from vedados v
          where v.organization_id = c2.organization_id and v.channel_session_id = c2.channel_session_id
       );
end;
$$;

revoke all on function public.fn_contatos_vedados() from public, anon;
grant execute on function public.fn_contatos_vedados() to authenticated, service_role;

-- Quem pode ver a conexão, para o SERVIDOR escolher a quem avisar (push, sino,
-- aviso dentro do app). NULL = conexão aberta, sem restrição: vale a regra de
-- sempre. Na conexão PRIVADA o aviso vai só a quem foi convidado — inclusive
-- entre os admins: o aviso mostra um trecho da mensagem sem passar pela
-- auditoria, e o admin não convidado continua podendo ABRIR a conversa (com
-- registro). Só service_role: não há sessão de quem é avisado.
create or replace function public.fn_pessoas_que_veem_o_canal(p_org uuid, p_canal uuid)
returns uuid[]
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_privado boolean;
  v_tem_regra boolean;
begin
  select cs.is_private into v_privado
    from public.channel_sessions cs
   where cs.organization_id = p_org and cs.id = p_canal;
  if not found then
    return null;
  end if;
  v_tem_regra := exists (
    select 1 from public.channel_session_access a
     where a.organization_id = p_org and a.channel_session_id = p_canal
  );
  if not v_privado and not v_tem_regra then
    return null;
  end if;
  return coalesce((
    select array_agg(distinct uo.user_id)
      from public.user_organizations uo
     where uo.organization_id = p_org
       and uo.revoked_at is null
       and (
         (not v_privado and uo.role in ('admin', 'manager', 'viewer'))
         or exists (
           select 1 from public.channel_session_access a
            where a.organization_id = p_org
              and a.channel_session_id = p_canal
              and a.can_view
              and (
                a.user_id = uo.user_id
                or exists (
                  select 1 from public.attendant_sector_members m
                   where m.organization_id = p_org
                     and m.sector_id = a.sector_id
                     and m.user_id = uo.user_id
                )
              )
         )
       )
  ), '{}'::uuid[]);
end;
$$;

revoke all on function public.fn_pessoas_que_veem_o_canal(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_pessoas_que_veem_o_canal(uuid, uuid) to service_role;

-- A porta da tela: grava o privado e a lista inteira de uma vez (substitui).
-- Só admin (ou platform admin full). `p_regras`: [{user_id|sector_id, can_view,
-- can_reply, can_export}]. Quem marca a conexão como privada entra na lista com
-- as três permissões: o acesso do dono ao próprio canal não é administrativo e
-- não gera auditoria a cada abertura.
create or replace function public.fn_definir_acesso_ao_canal(
  p_org uuid, p_canal uuid, p_privado boolean, p_regras jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  v_user uuid;
  v_setor uuid;
  v_total int := 0;
begin
  if auth.uid() is null
     or not (public.fn_role_at_least(p_org, 'admin') or public.fn_is_platform_admin_full()) then
    raise exception 'acesso_ao_canal_proibido' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.channel_sessions where organization_id = p_org and id = p_canal
  ) then
    raise exception 'acesso_ao_canal_canal_inexistente' using errcode = 'PT404';
  end if;
  if p_regras is null or jsonb_typeof(p_regras) <> 'array' then
    raise exception 'acesso_ao_canal_regras_invalidas' using errcode = '22023';
  end if;
  if jsonb_array_length(p_regras) > 500 then
    raise exception 'acesso_ao_canal_regras_demais' using errcode = '22023';
  end if;

  delete from public.channel_session_access
   where organization_id = p_org and channel_session_id = p_canal;

  for r in select * from jsonb_array_elements(p_regras) loop
    v_user := nullif(r->>'user_id', '')::uuid;
    v_setor := nullif(r->>'sector_id', '')::uuid;
    if (v_user is null) = (v_setor is null) then
      raise exception 'acesso_ao_canal_regra_sem_alvo' using errcode = '22023';
    end if;
    if v_user is not null and not exists (
      select 1 from public.user_organizations
       where organization_id = p_org and user_id = v_user and revoked_at is null
    ) then
      raise exception 'acesso_ao_canal_pessoa_de_fora' using errcode = '22023';
    end if;
    if v_setor is not null and not exists (
      select 1 from public.attendant_sectors where organization_id = p_org and id = v_setor
    ) then
      raise exception 'acesso_ao_canal_setor_de_fora' using errcode = '22023';
    end if;
    insert into public.channel_session_access
      (organization_id, channel_session_id, user_id, sector_id, can_view, can_reply, can_export, created_by)
    values (
      p_org, p_canal, v_user, v_setor,
      coalesce((r->>'can_view')::boolean, true),
      coalesce((r->>'can_reply')::boolean, false),
      coalesce((r->>'can_export')::boolean, false),
      auth.uid()
    )
    on conflict do nothing;
    v_total := v_total + 1;
  end loop;

  if p_privado and not exists (
    select 1 from public.channel_session_access
     where organization_id = p_org and channel_session_id = p_canal and user_id = auth.uid()
  ) and exists (
    select 1 from public.user_organizations
     where organization_id = p_org and user_id = auth.uid() and revoked_at is null
  ) then
    insert into public.channel_session_access
      (organization_id, channel_session_id, user_id, can_view, can_reply, can_export, created_by)
    values (p_org, p_canal, auth.uid(), true, true, true, auth.uid());
    v_total := v_total + 1;
  end if;

  update public.channel_sessions set is_private = coalesce(p_privado, false)
   where organization_id = p_org and id = p_canal;

  return jsonb_build_object('is_private', coalesce(p_privado, false), 'regras', v_total);
end;
$$;

revoke all on function public.fn_canais_vedados() from public, anon;
revoke all on function public.fn_canais_sem_resposta() from public, anon;
revoke all on function public.fn_conversas_vedadas() from public, anon;
revoke all on function public.fn_conversas_sem_resposta() from public, anon;
revoke all on function public.fn_acesso_ao_canal(uuid, uuid) from public, anon;
revoke all on function public.fn_definir_acesso_ao_canal(uuid, uuid, boolean, jsonb) from public, anon;
grant execute on function public.fn_canais_vedados() to authenticated, service_role;
grant execute on function public.fn_canais_sem_resposta() to authenticated, service_role;
grant execute on function public.fn_conversas_vedadas() to authenticated, service_role;
grant execute on function public.fn_conversas_sem_resposta() to authenticated, service_role;
grant execute on function public.fn_acesso_ao_canal(uuid, uuid) to authenticated, service_role;
grant execute on function public.fn_definir_acesso_ao_canal(uuid, uuid, boolean, jsonb) to authenticated;

-- ---- permissão por canal e canal privado: tabela e políticas (migration 9515) ----
-- SEGUNDA metade do espelho da 9515. Fica no fim porque a FK referencia
-- `attendant_sectors`, que nasce no apêndice da 9062. Não cria função.
comment on column public.channel_sessions.is_private is
  'Conexão privada (migration 9515): só quem tem linha em channel_session_access com can_view enxerga a conexão, as conversas e as mensagens dela. O admin vê, e a aplicação registra o acesso na auditoria. Ver docs/specs/permissao-por-canal.md.';

create table if not exists public.channel_session_access (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations(id) on delete cascade,
  channel_session_id uuid not null,
  user_id            uuid,
  sector_id          uuid,
  can_view           boolean not null default true,
  can_reply          boolean not null default false,
  can_export         boolean not null default false,
  created_by         uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint channel_session_access_um_alvo check ((user_id is null) <> (sector_id is null)),
  constraint channel_session_access_canal_fkey
    foreign key (organization_id, channel_session_id)
    references public.channel_sessions (organization_id, id) on delete cascade,
  constraint channel_session_access_setor_fkey
    foreign key (organization_id, sector_id)
    references public.attendant_sectors (organization_id, id) on delete cascade
);

create unique index if not exists channel_session_access_pessoa_unica
  on public.channel_session_access (organization_id, channel_session_id, user_id)
  where user_id is not null;
create unique index if not exists channel_session_access_setor_unico
  on public.channel_session_access (organization_id, channel_session_id, sector_id)
  where sector_id is not null;
create index if not exists channel_session_access_por_pessoa
  on public.channel_session_access (user_id) where user_id is not null;

comment on table public.channel_session_access is
  'Permissão por canal (migration 9515): quem vê, responde e exporta cada conexão. Pessoa (user_id) ou setor (sector_id), exatamente um. Conexão sem linha e não privada fica aberta, como sempre. Escrita só pela fn_definir_acesso_ao_canal. Ver docs/specs/permissao-por-canal.md.';

alter table public.channel_session_access enable row level security;

drop policy if exists channel_session_access_select on public.channel_session_access;
create policy channel_session_access_select on public.channel_session_access
  for select to authenticated using (
    (select public.fn_is_platform_admin())
    or public.fn_role_at_least(organization_id, 'admin')
    or (
      organization_id in (select public.fn_user_org_ids())
      and (
        user_id = auth.uid()
        or exists (
          select 1 from public.attendant_sector_members m
           where m.organization_id = channel_session_access.organization_id
             and m.sector_id = channel_session_access.sector_id
             and m.user_id = auth.uid()
        )
      )
    )
  );
-- Sem política de escrita para authenticated: a escrita é só pela função.

-- Escrita só pela fn_definir_acesso_ao_canal: nada de INSERT, UPDATE ou
-- DELETE direto, nem para quem está logado (a tabela nova nasce com tudo).
revoke all on table public.channel_session_access from anon, authenticated;
grant select on table public.channel_session_access to authenticated;
grant all on table public.channel_session_access to service_role;

-- ---- a regra nas conversas e na conexão ----
--
-- RESTRITIVAS: somam-se (AND) às permissivas que já existem, sem reescrevê-las.
-- `messages` herda a leitura (a política dela consulta `conversations`).
do $canal_vedado$ begin
  drop policy if exists canal_vedado on public.conversations;
  -- Uma política por operação (o projeto não aceita política "for all":
  -- tests/invariants/rbac-config-ia-canais.test.ts).
  create policy canal_vedado on public.conversations
    as restrictive for select to authenticated
    using (
      channel_session_id is null
      or (organization_id, channel_session_id) not in (
           select v.organization_id, v.channel_session_id from public.fn_canais_vedados() v
         )
    );
  drop policy if exists canal_vedado_insercao on public.conversations;
  create policy canal_vedado_insercao on public.conversations
    as restrictive for insert to authenticated
    with check (
      channel_session_id is null
      or (organization_id, channel_session_id) not in (
           select v.organization_id, v.channel_session_id from public.fn_canais_vedados() v
         )
    );
  drop policy if exists canal_vedado_alteracao on public.conversations;
  create policy canal_vedado_alteracao on public.conversations
    as restrictive for update to authenticated
    using (
      channel_session_id is null
      or (organization_id, channel_session_id) not in (
           select v.organization_id, v.channel_session_id from public.fn_canais_vedados() v
         )
    )
    with check (
      channel_session_id is null
      or (organization_id, channel_session_id) not in (
           select v.organization_id, v.channel_session_id from public.fn_canais_vedados() v
         )
    );
  drop policy if exists canal_vedado_exclusao on public.conversations;
  create policy canal_vedado_exclusao on public.conversations
    as restrictive for delete to authenticated
    using (
      channel_session_id is null
      or (organization_id, channel_session_id) not in (
           select v.organization_id, v.channel_session_id from public.fn_canais_vedados() v
         )
    );

  drop policy if exists canal_vedado on public.channel_sessions;
  create policy canal_vedado on public.channel_sessions
    as restrictive for select to authenticated
    using (
      (organization_id, id) not in (
        select v.organization_id, v.channel_session_id from public.fn_canais_vedados() v
      )
    );

  -- Quem não pode responder não grava mensagem de saída na conversa.
  drop policy if exists canal_sem_resposta on public.messages;
  create policy canal_sem_resposta on public.messages
    as restrictive for insert to authenticated
    with check (
      direction <> 'outbound'
      or conversation_id not in (select public.fn_conversas_sem_resposta())
    );

  -- Alterar ou apagar mensagem de conversa vedada: a gravação de messages só
  -- confere a organização, então sem isto bastaria o id.
  drop policy if exists canal_vedado_alteracao on public.messages;
  create policy canal_vedado_alteracao on public.messages
    as restrictive for update to authenticated
    using (conversation_id not in (select public.fn_conversas_vedadas()))
    with check (conversation_id not in (select public.fn_conversas_vedadas()));
  drop policy if exists canal_vedado_exclusao on public.messages;
  create policy canal_vedado_exclusao on public.messages
    as restrictive for delete to authenticated
    using (conversation_id not in (select public.fn_conversas_vedadas()));

  -- O contato que só conversou por conexões vedadas some da lista, da busca e
  -- da exportação de contatos de quem não as vê.
  drop policy if exists canal_vedado on public.contacts;
  create policy canal_vedado on public.contacts
    as restrictive for select to authenticated
    using (id not in (select public.fn_contatos_vedados()));
end $canal_vedado$;

-- O conteúdo da conversa que mora em outra tabela. Lista explícita: objetos de
-- negócio (propostas, agendamentos, pagamentos, campanhas) ficam de fora — eles
-- têm vida própria fora do atendimento, e escondê-los mudaria telas que não são
-- de conversa (docs/specs/permissao-por-canal.md, "Onde a regra entra").
do $conteudo_da_conversa$
declare
  t text;
begin
  foreach t in array array[
    'agent_case_chat_messages', 'agent_cases', 'agent_turn_traces', 'ai_invocations',
    'ai_router_decisions', 'contact_field_proposals', 'conversation_assignment_events',
    'conversation_drafts', 'conversation_notes', 'conversation_participants',
    'demanda_conversas', 'followup_enrollments', 'jev_observacoes', 'jev_router_decisions',
    'lead_checkpoints', 'lead_field_proposals', 'mensagens_agendadas_envios',
    'passagens_de_atendimento', 'satisfacao_do_atendimento'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists canal_vedado on public.%I', t);
      execute format(
        'create policy canal_vedado on public.%I as restrictive for select to authenticated '
        'using (conversation_id is null or conversation_id not in (select public.fn_conversas_vedadas()))',
        t
      );
    end if;
  end loop;

  -- As que têm a conexão na própria linha: comparação direta, mais barata.
  foreach t in array array[
    'ai_agent_runs', 'ai_reply_drafts', 'before_send_traces', 'channel_session_groups',
    'channel_session_health', 'channel_session_warmup', 'importacoes_de_historico',
    'mensagens_agendadas', 'outbound_copies', 'pacing_ledger', 'voice_calls',
    'webhook_events_log'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists canal_vedado on public.%I', t);
      execute format(
        'create policy canal_vedado on public.%I as restrictive for select to authenticated '
        'using (channel_session_id is null or (organization_id, channel_session_id) not in '
        '(select v.organization_id, v.channel_session_id from public.fn_canais_vedados() v))',
        t
      );
    end if;
  end loop;
end $conteudo_da_conversa$;

notify pgrst, 'reload schema';
