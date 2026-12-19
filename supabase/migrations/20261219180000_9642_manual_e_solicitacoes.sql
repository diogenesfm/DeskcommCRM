-- manifest: **Manual do sistema e solicitações de desenvolvimento pelo MCP.** `manual_do_sistema` guarda o manual de uso da instalação, uma linha por seção, para `crm_search_manual`; é da instalação (sem `organization_id`), não tem dado de cliente, e só o `service_role` lê e escreve. `solicitacoes_de_desenvolvimento` guarda o que a equipe pede pelo conector (recurso, melhoria ou erro), com número único na instalação: membro da organização lê as próprias; escrita só pelo `service_role`. `fn_buscar_no_manual` busca em português e ordena primeiro quem tem mais palavras da pergunta. Desenho: docs/specs/manual-e-solicitacoes.md. Reaplicável.

create table if not exists public.manual_do_sistema (
  id             uuid primary key default gen_random_uuid(),
  arquivo        text not null check (length(arquivo) between 1 and 120),
  pagina         text not null check (length(pagina) between 1 and 160),
  ordem_pagina   integer not null check (ordem_pagina >= 0),
  secao          text not null check (length(secao) between 1 and 240),
  ordem_secao    integer not null check (ordem_secao >= 0),
  texto          text not null check (length(texto) <= 60000),
  versao         text not null check (length(versao) between 1 and 40),
  atualizado_em  timestamptz not null default now(),
  busca          tsvector generated always as (
    setweight(to_tsvector('portuguese'::regconfig, pagina), 'A')
    || setweight(to_tsvector('portuguese'::regconfig, secao), 'B')
    || setweight(to_tsvector('portuguese'::regconfig, texto), 'D')
  ) stored,
  unique (arquivo, pagina, ordem_secao)
);

create index if not exists idx_manual_do_sistema_busca
  on public.manual_do_sistema using gin (busca);

alter table public.manual_do_sistema enable row level security;
revoke all on table public.manual_do_sistema from public, anon, authenticated;
grant all on table public.manual_do_sistema to service_role;

create table if not exists public.solicitacoes_de_desenvolvimento (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  numero           bigint generated always as identity unique,
  tipo             text not null check (tipo in ('recurso', 'melhoria', 'erro')),
  titulo           text not null check (length(titulo) between 3 and 160),
  descricao        text not null check (length(descricao) between 10 and 4000),
  como_e_hoje      text check (length(como_e_hoje) <= 2000),
  como_deveria     text check (length(como_deveria) <= 2000),
  area             text check (length(area) <= 120),
  urgencia         text not null default 'media' check (urgencia in ('baixa', 'media', 'alta')),
  situacao         text not null default 'nova'
                     check (situacao in ('nova', 'em_analise', 'em_construcao', 'publicada', 'recusada')),
  resposta         text check (length(resposta) <= 2000),
  versao           text check (length(versao) <= 40),
  solicitado_por   uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists idx_solicitacoes_de_desenvolvimento_org
  on public.solicitacoes_de_desenvolvimento (organization_id, situacao, numero desc);

alter table public.solicitacoes_de_desenvolvimento enable row level security;

drop policy if exists solicitacoes_de_desenvolvimento_select on public.solicitacoes_de_desenvolvimento;
create policy solicitacoes_de_desenvolvimento_select on public.solicitacoes_de_desenvolvimento
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
  );

revoke all on table public.solicitacoes_de_desenvolvimento from public, anon, authenticated;
grant select on table public.solicitacoes_de_desenvolvimento to authenticated;
grant all on table public.solicitacoes_de_desenvolvimento to service_role;

create or replace function public.fn_buscar_no_manual(p_busca text, p_limite integer default 5)
  returns table (arquivo text, pagina text, secao text, texto text, versao text)
  language sql
  stable
  set search_path to 'public', 'pg_temp'
as $$
  with q as (
    select tsvector_to_array(to_tsvector('portuguese'::regconfig, p_busca)) as termos,
           replace(plainto_tsquery('portuguese'::regconfig, p_busca)::text, ' & ', ' | ')::tsquery as alguma
  )
  select m.arquivo, m.pagina, m.secao, m.texto, m.versao
    from public.manual_do_sistema m, q
   where m.busca @@ q.alguma
   order by (select count(*) from unnest(q.termos) t where t = any (tsvector_to_array(m.busca))) desc,
            ts_rank(m.busca, q.alguma) desc, m.ordem_pagina, m.ordem_secao
   limit least(greatest(coalesce(p_limite, 5), 1), 10)
$$;

revoke all on function public.fn_buscar_no_manual(text, integer) from public, anon, authenticated;
grant execute on function public.fn_buscar_no_manual(text, integer) to service_role;

notify pgrst, 'reload schema';
