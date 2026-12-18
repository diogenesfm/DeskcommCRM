-- manifest: **Permissões por cargo e por pessoa.** `permissoes_do_cargo` (o padrão da empresa para Somente leitura, Atendente e Gerente, recurso por recurso) e `permissoes_da_pessoa` (exceções por pessoa). As duas guardam só as DIFERENÇAS em relação ao padrão de fábrica, que mora em `lib/permissoes/recursos.ts`: empresa que não mexer em nada continua exatamente como antes. O Administrador não tem linha (o CHECK recusa o cargo `admin`) e é sempre "Gerencia". Leitura só para o admin da organização; escrita só pelo `service_role`, nas rotas `app/api/v1/permissoes`. `fn_minhas_permissoes(org)` é o que a porta central (`proxy.ts`) lê: o cargo de quem chama, o padrão do cargo dele e as exceções dele; `null` para quem não é membro ativo. Desenho: docs/specs/permissoes-por-cargo.md. Gates: tests/invariants/permissoes-por-cargo.test.ts.

create table if not exists public.permissoes_do_cargo (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  recurso          text not null check (length(recurso) between 1 and 200),
  cargo            text not null check (cargo in ('viewer', 'agent', 'manager')),
  nivel            text not null check (nivel in ('nenhum', 'ver', 'gerenciar')),
  updated_by       uuid references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now(),
  primary key (organization_id, recurso, cargo)
);

create table if not exists public.permissoes_da_pessoa (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  recurso          text not null check (length(recurso) between 1 and 200),
  nivel            text not null check (nivel in ('nenhum', 'ver', 'gerenciar')),
  updated_by       uuid references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now(),
  primary key (organization_id, user_id, recurso)
);

alter table public.permissoes_do_cargo enable row level security;
alter table public.permissoes_da_pessoa enable row level security;

drop policy if exists permissoes_do_cargo_select on public.permissoes_do_cargo;
create policy permissoes_do_cargo_select on public.permissoes_do_cargo
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) = 'admin'
  );

drop policy if exists permissoes_da_pessoa_select on public.permissoes_da_pessoa;
create policy permissoes_da_pessoa_select on public.permissoes_da_pessoa
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) = 'admin'
  );

revoke all on table public.permissoes_do_cargo from public, anon, authenticated;
revoke all on table public.permissoes_da_pessoa from public, anon, authenticated;
grant select on table public.permissoes_do_cargo to authenticated;
grant select on table public.permissoes_da_pessoa to authenticated;
grant all on table public.permissoes_do_cargo to service_role;
grant all on table public.permissoes_da_pessoa to service_role;

-- O que vale para QUEM CHAMA: o cargo (a mesma fonte das policies), o padrão
-- da empresa para esse cargo e as exceções dessa pessoa. Nunca as linhas de
-- outra pessoa nem de outro cargo, e nada de organização de que ela não é
-- membro ativo (aí devolve null e a rota decide como sempre).
create or replace function public.fn_minhas_permissoes(p_org uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  with eu as (
    select public.fn_user_role_in_org(p_org) as cargo
  )
  select case when eu.cargo is null then null else jsonb_build_object(
    'cargo', eu.cargo,
    'cargo_padrao', coalesce((
      select jsonb_object_agg(c.recurso, c.nivel)
      from public.permissoes_do_cargo c
      where c.organization_id = p_org and c.cargo = eu.cargo
    ), '{}'::jsonb),
    'pessoa', coalesce((
      select jsonb_object_agg(p.recurso, p.nivel)
      from public.permissoes_da_pessoa p
      where p.organization_id = p_org and p.user_id = auth.uid()
    ), '{}'::jsonb)
  ) end
  from eu;
$$;

revoke all on function public.fn_minhas_permissoes(uuid) from public, anon;
grant execute on function public.fn_minhas_permissoes(uuid) to authenticated, service_role;
