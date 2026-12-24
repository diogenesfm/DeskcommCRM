-- manifest: **Saldo dos provedores de IA na tela Uso de IA.** Os provedores mais usados não informam o crédito restante pela chave, então o administrador informa o saldo e as recargas, e o CRM desconta o custo que já grava em `llm_calls`. `saldos_de_provedor_de_ia` é só acréscimo: um registro `saldo` recomeça a conta, um registro `recarga` soma. Leitura de gerente para cima; escrita só pelo `service_role`, na rota. `fn_saldo_dos_provedores` devolve, por provedor com chave ativa, o último saldo, as recargas e o gasto depois dele, o gasto de 7 e de 30 dias; `fn_gasto_de_ia_por_tipo` devolve o período por provedor, modelo e tipo de uso. Desenho: docs/specs/saldo-dos-provedores-de-ia.md. Reaplicável.

create table if not exists public.saldos_de_provedor_de_ia (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id) on delete cascade,
  provider              text not null check (length(btrim(provider)) between 1 and 60),
  tipo                  text not null check (tipo in ('saldo', 'recarga')),
  -- Centavo de DÓLAR, a unidade de `llm_calls.cost_cents`.
  valor_cents           numeric(14, 4) not null check (valor_cents >= 0 and (tipo = 'saldo' or valor_cents > 0)),
  -- O que a pessoa digitou, na moeda em que pagou.
  currency              text not null default 'USD' check (currency in ('USD', 'BRL')),
  valor_informado_cents bigint not null check (valor_informado_cents >= 0),
  cotacao               numeric(10, 4) check (cotacao > 0),
  criado_por            uuid references auth.users(id) on delete set null,
  created_at            timestamptz not null default now(),
  constraint saldos_de_provedor_de_ia_cotacao_na_moeda check ((currency = 'USD') = (cotacao is null))
);

create index if not exists idx_saldos_de_provedor_de_ia_org
  on public.saldos_de_provedor_de_ia (organization_id, provider, created_at desc);

alter table public.saldos_de_provedor_de_ia enable row level security;

drop policy if exists saldos_de_provedor_de_ia_select on public.saldos_de_provedor_de_ia;
create policy saldos_de_provedor_de_ia_select on public.saldos_de_provedor_de_ia
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'manager')
  );

revoke all on table public.saldos_de_provedor_de_ia from public, anon, authenticated, service_role;
grant select on table public.saldos_de_provedor_de_ia to authenticated;
grant select, insert on table public.saldos_de_provedor_de_ia to service_role;

create or replace function public.fn_saldo_dos_provedores(p_org uuid)
returns jsonb
  language sql
  stable
  security invoker
  set search_path to 'public', 'pg_temp'
as $$
  with provedores as (
    select distinct c.provider
      from public.ai_provider_credentials_safe c
     where c.organization_id = p_org and c.is_active
  ),
  ancoras as (
    select distinct on (s.provider) s.provider, s.valor_cents, s.created_at
      from public.saldos_de_provedor_de_ia s
     where s.organization_id = p_org and s.tipo = 'saldo'
     order by s.provider, s.created_at desc, s.id desc
  ),
  recargas as (
    select s.provider, sum(s.valor_cents) as total
      from public.saldos_de_provedor_de_ia s
      join ancoras a on a.provider = s.provider and s.created_at > a.created_at
     where s.organization_id = p_org and s.tipo = 'recarga'
     group by s.provider
  ),
  uso as (
    select l.provider,
           min(l.created_at) filter (where l.cost_cents > 0
             and l.created_at > now() - interval '30 days') as primeiro_gasto,
           sum(l.cost_cents) filter (where l.created_at > a.created_at) as desde_o_saldo,
           sum(l.cost_cents) filter (where l.created_at > now() - interval '7 days') as em_7_dias,
           sum(l.cost_cents) filter (where l.created_at > now() - interval '30 days') as em_30_dias,
           count(*) filter (where l.cost_cents is null and l.status = 'ok'
             and l.created_at > coalesce(a.created_at, now() - interval '30 days')) as sem_custo
      from public.llm_calls l
      join provedores p on p.provider = l.provider
      left join ancoras a on a.provider = l.provider
     where l.organization_id = p_org
       -- Só a janela que a conta usa: o histórico inteiro tem até 400 dias.
       and l.created_at > least(now() - interval '30 days', (select min(created_at) from ancoras))
     group by l.provider
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'provider', p.provider,
    'informado_cents', a.valor_cents,
    'informado_em', a.created_at,
    'recargas_cents', coalesce(r.total, 0),
    'gasto_desde_cents', coalesce(u.desde_o_saldo, 0),
    'gasto_7d_cents', coalesce(u.em_7_dias, 0),
    'gasto_30d_cents', coalesce(u.em_30_dias, 0),
    'primeiro_gasto_em', u.primeiro_gasto,
    'chamadas_sem_custo', coalesce(u.sem_custo, 0)
  ) order by p.provider), '[]'::jsonb)
    from provedores p
    left join ancoras a on a.provider = p.provider
    left join recargas r on r.provider = p.provider
    left join uso u on u.provider = p.provider;
$$;

revoke execute on function public.fn_saldo_dos_provedores(uuid) from public, anon;
grant execute on function public.fn_saldo_dos_provedores(uuid) to authenticated, service_role;

create or replace function public.fn_gasto_de_ia_por_tipo(
  p_org uuid,
  p_desde timestamptz,
  p_ate timestamptz,
  p_agent_id uuid default null,
  p_purpose text default null
)
returns jsonb
  language sql
  stable
  security invoker
  set search_path to 'public', 'pg_temp'
as $$
  select coalesce(jsonb_agg(to_jsonb(g) order by g.custo_cents desc, g.purpose, g.provider, g.model), '[]'::jsonb)
    from (
      select l.purpose, l.provider, l.model,
             count(*) as chamadas,
             count(*) filter (where l.status = 'erro') as falhas,
             count(*) filter (where l.status = 'ok' and l.cost_cents is null) as sem_custo,
             coalesce(sum(l.input_tokens), 0) as input_tokens,
             coalesce(sum(l.output_tokens), 0) as output_tokens,
             coalesce(sum(l.cost_cents), 0) as custo_cents
        from public.llm_calls l
       where l.organization_id = p_org
         and l.created_at >= p_desde
         and l.created_at <= p_ate
         and (p_agent_id is null or l.agent_id = p_agent_id)
         and (p_purpose is null or l.purpose = p_purpose)
       group by l.purpose, l.provider, l.model
    ) g;
$$;

revoke execute on function public.fn_gasto_de_ia_por_tipo(uuid, timestamptz, timestamptz, uuid, text) from public, anon;
grant execute on function public.fn_gasto_de_ia_por_tipo(uuid, timestamptz, timestamptz, uuid, text) to authenticated, service_role;

-- A trava do código de verificação (9644) alcança a tabela nova.
do $f$ begin perform public.fn_aplicar_trava_de_mfa(); end $f$;

notify pgrst, 'reload schema';
