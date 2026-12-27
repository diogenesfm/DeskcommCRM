-- manifest: **Avisos de pendência à equipe.** `equipe_avisos` ganha `user_id` (o usuário do CRM), `gestor` e `recebe_pendencias`; `equipe_conexoes` diz quem responde por cada conexão; `avisos_de_pendencia_config` guarda, por empresa, a conexão que envia e quais avisos valem (nasce desligado); `avisos_de_pendencia_envios` e `avisos_de_pendencia_clientes` são o registro do que já saiu, para ninguém ser avisado duas vezes da mesma espera. `fn_esperas_abertas` lista quem espera resposta agora. `relatorios_da_equipe_config` ganha o lembrete antes da checagem. Leitura só para admin; escrita só pelo `service_role`. Desenho: docs/specs/avisos-de-pendencia.md.

alter table public.equipe_avisos
  add column if not exists user_id uuid references auth.users(id) on delete set null,
  add column if not exists gestor boolean not null default false,
  add column if not exists recebe_pendencias boolean not null default false;

-- Um cadastro por usuário do CRM em cada empresa, entre os não arquivados.
create unique index if not exists equipe_avisos_usuario_unico
  on public.equipe_avisos (organization_id, user_id) where arquivado_em is null and user_id is not null;

create table if not exists public.equipe_conexoes (
  organization_id    uuid not null references public.organizations(id) on delete cascade,
  membro_id          uuid not null,
  channel_session_id uuid not null,
  created_at         timestamptz not null default now(),
  primary key (organization_id, membro_id, channel_session_id),
  foreign key (organization_id, membro_id)
    references public.equipe_avisos (organization_id, id) on delete cascade,
  foreign key (organization_id, channel_session_id)
    references public.channel_sessions (organization_id, id) on delete cascade
);
create index if not exists idx_equipe_conexoes_canal
  on public.equipe_conexoes (organization_id, channel_session_id);

create table if not exists public.avisos_de_pendencia_config (
  organization_id    uuid primary key references public.organizations(id) on delete cascade,
  ativo              boolean not null default false,
  channel_session_id uuid,
  sem_resposta       boolean not null default true,
  abertura           boolean not null default true,
  resumo_do_gestor   boolean not null default true,
  -- Só esperas que começaram depois de ligar geram aviso: o acumulado não vira disparo.
  ligado_em          timestamptz,
  configurado_por    uuid references auth.users(id) on delete set null,
  updated_at         timestamptz not null default now(),
  constraint avisos_de_pendencia_ativo_completo
    check (not ativo or ligado_em is not null),
  foreign key (organization_id, channel_session_id)
    references public.channel_sessions (organization_id, id) on delete set null (channel_session_id)
);

create table if not exists public.avisos_de_pendencia_envios (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id) on delete cascade,
  membro_id             uuid not null,
  tipo                  text not null check (tipo in ('sem_resposta', 'abertura', 'gestor', 'relatorio')),
  -- O momento a que o aviso se refere: a chave única impede a segunda via.
  chave                 text not null check (length(chave) between 1 and 40),
  clientes              integer not null default 0 check (clientes >= 0),
  tarefas               integer not null default 0 check (tarefas >= 0),
  mensagem_agendada_id  uuid references public.mensagens_agendadas(id) on delete set null,
  created_at            timestamptz not null default now(),
  unique (organization_id, membro_id, tipo, chave),
  foreign key (organization_id, membro_id)
    references public.equipe_avisos (organization_id, id) on delete cascade
);
create index if not exists idx_avisos_de_pendencia_envios_recentes
  on public.avisos_de_pendencia_envios (organization_id, created_at desc);
create index if not exists idx_avisos_de_pendencia_envios_mensagem
  on public.avisos_de_pendencia_envios (mensagem_agendada_id) where mensagem_agendada_id is not null;

create table if not exists public.avisos_de_pendencia_clientes (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  membro_id        uuid not null,
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  desde            timestamptz not null,
  created_at       timestamptz not null default now(),
  primary key (organization_id, membro_id, conversation_id, desde),
  foreign key (organization_id, membro_id)
    references public.equipe_avisos (organization_id, id) on delete cascade
);
create index if not exists idx_avisos_de_pendencia_clientes_conversa
  on public.avisos_de_pendencia_clientes (conversation_id);

alter table public.relatorios_da_equipe_config
  add column if not exists lembrete_horario text,
  add column if not exists ultimo_lembrete date;
do $$
begin
  alter table public.relatorios_da_equipe_config drop constraint if exists relatorios_da_equipe_lembrete_check;
  alter table public.relatorios_da_equipe_config add constraint relatorios_da_equipe_lembrete_check
    check (lembrete_horario is null or lembrete_horario ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
end
$$;

alter table public.equipe_conexoes enable row level security;
alter table public.avisos_de_pendencia_config enable row level security;
alter table public.avisos_de_pendencia_envios enable row level security;
alter table public.avisos_de_pendencia_clientes enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['equipe_conexoes', 'avisos_de_pendencia_config', 'avisos_de_pendencia_envios'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ('
      'organization_id in (select public.fn_user_org_ids()) '
      'and public.fn_user_role_in_org(organization_id) = ''admin'')',
      t || '_select', t
    );
  end loop;
end
$$;
revoke all on table public.equipe_conexoes from public, anon, authenticated;
grant select on table public.equipe_conexoes to authenticated;
grant all on table public.equipe_conexoes to service_role;
revoke all on table public.avisos_de_pendencia_config from public, anon, authenticated;
grant select on table public.avisos_de_pendencia_config to authenticated;
grant all on table public.avisos_de_pendencia_config to service_role;
revoke all on table public.avisos_de_pendencia_envios from public, anon, authenticated;
grant select on table public.avisos_de_pendencia_envios to authenticated;
grant all on table public.avisos_de_pendencia_envios to service_role;

-- O registro por conversa é só do servidor: ninguém lê pela API do banco.
revoke all on table public.avisos_de_pendencia_clientes from public, anon, authenticated;
grant all on table public.avisos_de_pendencia_clientes to service_role;

/*
  Quem espera resposta agora: conversa 1:1 aberta cuja última fala é do cliente.
  A mesma régua de fala de `fn_desempenho_do_atendimento` (automação, sistema,
  reação e envio que falhou não respondem ninguém). `chegou` é a primeira
  mensagem depois da última resposta; `textos` traz as últimas 20, cortadas, só
  para o servidor reconhecer o "ok, obrigado". Quem é da equipe não é cliente.
*/
create or replace function public.fn_esperas_abertas(p_org uuid, p_desde timestamptz)
returns table (
  conversation_id uuid,
  contact_id uuid,
  channel_session_id uuid,
  responsavel uuid,
  nome text,
  display_name text,
  chegou timestamptz,
  textos jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select c.id, ct.id, c.channel_session_id, c.assigned_to_user_id, ct.name, ct.display_name, f.chegou, f.textos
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
      select min(r.sent_at) as chegou,
             jsonb_agg(jsonb_build_object('tipo', r.type, 'texto', left(r.body, 120)) order by r.sent_at)
               filter (where r.ordem <= 20) as textos
        from (
          select m.sent_at, m.type, m.body, row_number() over (order by m.sent_at desc) as ordem
            from public.messages m
           where m.conversation_id = c.id
             and m.direction = 'inbound'
             and m.type not in ('reaction', 'system')
             and m.sent_at > coalesce(u.em, '-infinity'::timestamptz)
        ) r
    ) f
   where c.organization_id = p_org
     and not c.is_group
     and c.status not in ('resolved', 'closed', 'archived')
     and c.last_inbound_at >= p_desde
     and (c.snooze_until is null or c.snooze_until <= now())
     and not ct.is_personal and not ct.is_blocked and not ct.is_anonymized
     and ct.contact_type = 'cliente'
     and f.chegou >= p_desde
     and not exists (
       select 1 from public.equipe_avisos e
        where e.organization_id = p_org
          and e.arquivado_em is null
          and (e.contact_id = ct.id or e.telefone = ct.phone_number)
     );
$$;
revoke execute on function public.fn_esperas_abertas(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_esperas_abertas(uuid, timestamptz) to service_role;

-- A trava do código de verificação (9644) alcança as tabelas novas.
do $f$ begin perform public.fn_aplicar_trava_de_mfa(); end $f$;

notify pgrst, 'reload schema';
