-- manifest: **Relatórios do dia da equipe (fatia 3).** `equipe_avisos.campos_do_relatorio` (os contadores que cada pessoa informa, com as chaves do Quadro de Metas), `relatorios_da_equipe_config` (grupos lidos, horário e dias da checagem, telefone do resumo) e `relatorios_da_equipe` (um relatório por pessoa e dia, na forma do Quadro: `c`, `checklist`, `obs`, `ausente`, `nota`, `aviso`). Leitura só para admin da organização; escrita só pelo `service_role` (rotas de `app/api/v1/relatorios-da-equipe` e o cron da checagem). Desenho: docs/specs/avisos-e-relatorios-da-equipe.md, seção 4.

alter table public.equipe_avisos
  add column if not exists campos_do_relatorio jsonb not null default '[]'::jsonb;

do $$
begin
  alter table public.equipe_avisos drop constraint if exists equipe_avisos_campos_check;
  alter table public.equipe_avisos add constraint equipe_avisos_campos_check
    check (jsonb_typeof(campos_do_relatorio) = 'array' and jsonb_array_length(campos_do_relatorio) <= 40);
end
$$;

create table if not exists public.relatorios_da_equipe_config (
  organization_id    uuid primary key references public.organizations(id) on delete cascade,
  ativo              boolean not null default false,
  grupos             uuid[] not null default '{}' check (cardinality(grupos) <= 10),
  horario            text not null default '20:30' check (horario ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  dias               smallint[] not null default '{1,2,3,4,5}' check (dias <@ array[1,2,3,4,5,6,7]::smallint[]),
  tz                 text not null default 'America/Sao_Paulo' check (length(tz) between 1 and 64),
  telefone_do_resumo text check (telefone_do_resumo is null or telefone_do_resumo ~ '^\+[1-9][0-9]{7,14}$'),
  configurado_por    uuid references auth.users(id) on delete set null,
  ultima_checagem    date,
  updated_at         timestamptz not null default now()
);

create table if not exists public.relatorios_da_equipe (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  membro_id        uuid not null,
  data             date not null,
  c                jsonb not null default '{}'::jsonb check (jsonb_typeof(c) = 'object'),
  checklist        jsonb not null default '[]'::jsonb check (jsonb_typeof(checklist) = 'array'),
  obs              text check (obs is null or length(obs) <= 4000),
  ausente          boolean not null default false,
  nota             text check (nota is null or length(nota) <= 500),
  aviso            text check (aviso is null or length(aviso) <= 500),
  situacao         text not null default 'lido' check (situacao in ('lido', 'a_conferir', 'corrigido', 'ausente')),
  message_id       uuid references public.messages(id) on delete set null,
  texto            text check (texto is null or length(texto) <= 8000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, membro_id, data),
  foreign key (organization_id, membro_id)
    references public.equipe_avisos (organization_id, id) on delete cascade
);

create index if not exists idx_relatorios_da_equipe_data
  on public.relatorios_da_equipe (organization_id, data desc);
create index if not exists idx_relatorios_da_equipe_mensagem
  on public.relatorios_da_equipe (message_id) where message_id is not null;

alter table public.relatorios_da_equipe_config enable row level security;
alter table public.relatorios_da_equipe enable row level security;

drop policy if exists relatorios_da_equipe_config_select on public.relatorios_da_equipe_config;
create policy relatorios_da_equipe_config_select on public.relatorios_da_equipe_config
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) = 'admin'
  );

drop policy if exists relatorios_da_equipe_select on public.relatorios_da_equipe;
create policy relatorios_da_equipe_select on public.relatorios_da_equipe
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) = 'admin'
  );

revoke all on table public.relatorios_da_equipe_config from public, anon, authenticated;
revoke all on table public.relatorios_da_equipe from public, anon, authenticated;
grant select on table public.relatorios_da_equipe_config to authenticated;
grant select on table public.relatorios_da_equipe to authenticated;
grant all on table public.relatorios_da_equipe_config to service_role;
grant all on table public.relatorios_da_equipe to service_role;
