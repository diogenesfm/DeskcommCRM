-- manifest: **Lista de programas.** `programas` guarda o que a empresa instala (versões, sistema, licença, valor); `programa_solicitacoes` e `programa_pedidos`, o que os clientes pediram e ainda não há, somando pedidos do mesmo programa na solicitação aberta; `programas_config`, quem recebe as solicitações. Só o `service_role` lê e escreve (as rotas conferem cargo e módulo); anonimizar o contato apaga o texto livre do pedido. Desenho: docs/specs/lista-de-programas.md.

create table if not exists public.programas (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  nome             text not null check (length(nome) between 1 and 120),
  versoes          text check (length(versoes) <= 200),
  sistema          text check (sistema in ('windows', 'mac', 'ambos')),
  site             text check (length(site) <= 500 and site ~* '^https?://'),
  licenca          text check (length(licenca) <= 200),
  requisitos       text check (length(requisitos) <= 500),
  remoto           boolean,
  valor            text check (length(valor) <= 200),
  observacoes      text check (length(observacoes) <= 1000),
  -- Nome e versões sem acento nem caixa: importar de novo não duplica.
  chave            text not null check (length(chave) between 1 and 400),
  criado_por       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, chave)
);

create table if not exists public.programa_solicitacoes (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  programa         text not null check (length(programa) between 1 and 120),
  chave            text not null check (length(chave) between 1 and 400),
  situacao         text not null default 'aberta' check (situacao in ('aberta', 'conseguimos', 'nao_conseguimos')),
  programa_id      uuid references public.programas(id) on delete set null,
  motivo           text check (length(motivo) <= 300),
  alternativa      text check (length(alternativa) <= 120),
  respondida_por   uuid references auth.users(id) on delete set null,
  respondida_em    timestamptz,
  created_at       timestamptz not null default now()
);
create unique index if not exists uq_programa_solicitacoes_aberta
  on public.programa_solicitacoes (organization_id, chave) where situacao = 'aberta';

create table if not exists public.programa_pedidos (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations(id) on delete cascade,
  solicitacao_id         uuid not null references public.programa_solicitacoes(id) on delete cascade,
  -- FK de uma coluna: é a que `fn_mesclar_contatos` reponta ao juntar duplicados.
  contact_id             uuid references public.contacts(id) on delete set null,
  versao                 text check (length(versao) <= 80),
  sistema                text check (sistema in ('windows', 'mac')),
  uso                    text check (length(uso) <= 300),
  tem_licenca            boolean,
  precisa_ate            date,
  responder_ate          date not null,
  tarefa_id              uuid references public.crm_tasks(id) on delete set null,
  pedido_por             uuid references auth.users(id) on delete set null,
  mensagem_preparada_em  timestamptz,
  created_at             timestamptz not null default now()
);
create index if not exists idx_programa_pedidos_solicitacao on public.programa_pedidos (solicitacao_id);
create index if not exists idx_programa_pedidos_contato on public.programa_pedidos (contact_id) where contact_id is not null;

create table if not exists public.programas_config (
  organization_id  uuid primary key references public.organizations(id) on delete cascade,
  responsavel_id   uuid references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now()
);

alter table public.programas enable row level security;
alter table public.programa_solicitacoes enable row level security;
alter table public.programa_pedidos enable row level security;
alter table public.programas_config enable row level security;
revoke all on table public.programas, public.programa_solicitacoes, public.programa_pedidos, public.programas_config from public, anon, authenticated;
grant all on table public.programas, public.programa_solicitacoes, public.programa_pedidos, public.programas_config to service_role;

-- LGPD: fica a contagem do que pedem, sai o que a pessoa contou.
create or replace function public.fn_programa_pedidos_contato_anonimizado()
  returns trigger
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $$
begin
  update public.programa_pedidos set uso = null
   where organization_id = new.organization_id and contact_id = new.id;
  return new;
end$$;
revoke all on function public.fn_programa_pedidos_contato_anonimizado() from public, anon, authenticated;

drop trigger if exists trg_contacts_anonimizado_programa_pedidos on public.contacts;
create trigger trg_contacts_anonimizado_programa_pedidos
  after update of is_anonymized on public.contacts
  for each row
  when (new.is_anonymized is true and old.is_anonymized is distinct from true)
  execute function public.fn_programa_pedidos_contato_anonimizado();

-- A trava do código de verificação (9644) alcança as tabelas novas.
do $f$ begin perform public.fn_aplicar_trava_de_mfa(); end $f$;

notify pgrst, 'reload schema';
