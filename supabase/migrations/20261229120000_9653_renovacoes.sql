-- manifest: **Renovações.** `renovacoes` guarda as vendas que vencem (licença de antivírus, assinatura): cliente, produto, compra, vencimento e o andamento da renovação, com a chave que impede importar a mesma venda duas vezes. Nunca guarda chave de licença. Só o `service_role` lê e escreve (as rotas exigem gestor); anonimizar o contato apaga nome, telefone, e-mail e anotações. Desenho: docs/specs/renovacoes.md.

create table if not exists public.renovacoes (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations(id) on delete cascade,
  -- FK de uma coluna: é a que `fn_mesclar_contatos` reponta ao juntar duplicados.
  contact_id        uuid references public.contacts(id) on delete set null,
  nome              text not null check (length(nome) between 1 and 160),
  telefone          text check (telefone ~ '^\+\d{8,15}$'),
  email             text check (length(email) <= 200),
  produto           text not null check (length(produto) between 1 and 200),
  quantidade        integer not null default 1 check (quantidade between 1 and 9999),
  valor_centavos    bigint check (valor_centavos >= 0),
  comprado_em       date not null,
  vence_em          date not null,
  -- O produto não dizia o prazo: valeu um ano, e a tela pede para conferir.
  prazo_estimado    boolean not null default false,
  vendedor          text check (length(vendedor) <= 120),
  equipamento       text check (length(equipamento) <= 200),
  observacao        text check (length(observacao) <= 1000),
  situacao          text not null default 'ativa' check (situacao in ('ativa', 'avisada', 'renovada', 'nao_renovou')),
  preparada_em      timestamptz,
  chave_importacao  text not null check (length(chave_importacao) between 1 and 80),
  criada_por        uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (vence_em >= comprado_em),
  unique (organization_id, chave_importacao)
);
create index if not exists idx_renovacoes_vencimento on public.renovacoes (organization_id, vence_em);
create index if not exists idx_renovacoes_contato on public.renovacoes (contact_id) where contact_id is not null;

alter table public.renovacoes enable row level security;
revoke all on table public.renovacoes from public, anon, authenticated;
grant all on table public.renovacoes to service_role;

-- LGPD: a venda fica, a pessoa sai. Alcança também a linha ainda sem contato ligado, pelo telefone ou e-mail.
create or replace function public.fn_renovacoes_contato_anonimizado()
  returns trigger
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $$
begin
  update public.renovacoes
     set nome = '[redigido]', telefone = null, email = null, equipamento = null, observacao = null,
         situacao = case when situacao in ('ativa', 'avisada') then 'nao_renovou' else situacao end,
         -- A chave é um resumo do nome e do telefone: troca-se também.
         chave_importacao = 'redigida-' || id::text,
         updated_at = now()
   where organization_id = new.organization_id
     and (contact_id = new.id
          or (contact_id is null and telefone = old.phone_number)
          or (contact_id is null and lower(email) = lower(old.email)));
  return new;
end$$;
revoke all on function public.fn_renovacoes_contato_anonimizado() from public, anon, authenticated;

drop trigger if exists trg_contacts_anonimizado_renovacoes on public.contacts;
create trigger trg_contacts_anonimizado_renovacoes
  after update of is_anonymized on public.contacts
  for each row
  when (new.is_anonymized is true and old.is_anonymized is distinct from true)
  execute function public.fn_renovacoes_contato_anonimizado();

-- A trava do código de verificação (9644) alcança a tabela nova.
do $f$ begin perform public.fn_aplicar_trava_de_mfa(); end $f$;

notify pgrst, 'reload schema';
