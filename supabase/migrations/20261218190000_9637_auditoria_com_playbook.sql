-- manifest: **Auditoria do atendimento com playbook de vendas e critérios.** `playbooks_de_venda` guarda o playbook de cada organização em versões imutáveis (a ativa é a de maior número): todo membro da organização lê; escrita só pelo `service_role` (rota `app/api/v1/followup-de-anuncios/playbook`, gestor ou admin), e versão salva não muda (`fn_playbooks_de_venda_imutavel` recusa UPDATE de qualquer papel). `auditorias_de_atendimento` ganha `criterios` (nota de 0 a 10 por critério, com justificativa e as mensagens que a comprovam), `nota_final` (0 a 100, ponderada), `autor` (pessoa, agente de IA ou os dois), `playbook_versao` e a revisão do gestor (`nota_revisada` com `motivo_da_revisao` obrigatório, `revisada_por`, `revisada_em`). Na anonimização do contato (9627), `fn_auditorias_de_atendimento_contato_anonimizado` passa a apagar também a justificativa e as evidências de cada critério e o motivo da revisão: a nota de cada critério fica. Desenho: docs/specs/followup-de-anuncios.md, seção 3.1. Reaplicável.

create table if not exists public.playbooks_de_venda (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  versao           integer not null check (versao >= 1),
  conteudo         text not null check (length(conteudo) between 1 and 40000),
  criado_por       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  unique (organization_id, versao)
);

alter table public.playbooks_de_venda enable row level security;

drop policy if exists playbooks_de_venda_select on public.playbooks_de_venda;
create policy playbooks_de_venda_select on public.playbooks_de_venda
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
  );

revoke all on table public.playbooks_de_venda from public, anon, authenticated;
grant select on table public.playbooks_de_venda to authenticated;
grant all on table public.playbooks_de_venda to service_role;

-- Versão salva não muda: quem quer outro texto salva uma versão nova.
create or replace function public.fn_playbooks_de_venda_imutavel()
  returns trigger
  language plpgsql
  set search_path to 'public', 'pg_temp'
as $$
begin
  raise exception 'playbooks_de_venda: versão salva não muda; salve uma versão nova'
    using errcode = 'check_violation';
end$$;

revoke all on function public.fn_playbooks_de_venda_imutavel() from public, anon, authenticated;

drop trigger if exists trg_playbooks_de_venda_imutavel on public.playbooks_de_venda;
create trigger trg_playbooks_de_venda_imutavel
  before update on public.playbooks_de_venda
  for each row execute function public.fn_playbooks_de_venda_imutavel();

alter table public.auditorias_de_atendimento
  add column if not exists criterios jsonb not null default '[]'::jsonb,
  add column if not exists nota_final smallint,
  add column if not exists autor text,
  add column if not exists playbook_versao integer,
  add column if not exists nota_revisada smallint,
  add column if not exists motivo_da_revisao text,
  add column if not exists revisada_por uuid references auth.users(id) on delete set null,
  add column if not exists revisada_em timestamptz;

alter table public.auditorias_de_atendimento drop constraint if exists auditorias_de_atendimento_criterios_check;
alter table public.auditorias_de_atendimento add constraint auditorias_de_atendimento_criterios_check
  check (jsonb_typeof(criterios) = 'array' and jsonb_array_length(criterios) <= 12);
alter table public.auditorias_de_atendimento drop constraint if exists auditorias_de_atendimento_nota_final_check;
alter table public.auditorias_de_atendimento add constraint auditorias_de_atendimento_nota_final_check
  check (nota_final is null or nota_final between 0 and 100);
alter table public.auditorias_de_atendimento drop constraint if exists auditorias_de_atendimento_autor_check;
alter table public.auditorias_de_atendimento add constraint auditorias_de_atendimento_autor_check
  check (autor is null or autor in ('pessoa', 'agente', 'misto'));
alter table public.auditorias_de_atendimento drop constraint if exists auditorias_de_atendimento_playbook_versao_check;
alter table public.auditorias_de_atendimento add constraint auditorias_de_atendimento_playbook_versao_check
  check (playbook_versao is null or playbook_versao >= 1);
alter table public.auditorias_de_atendimento drop constraint if exists auditorias_de_atendimento_revisao_check;
alter table public.auditorias_de_atendimento add constraint auditorias_de_atendimento_revisao_check
  check (
    (nota_revisada is null and motivo_da_revisao is null and revisada_em is null)
    or (nota_revisada between 0 and 100 and length(motivo_da_revisao) between 1 and 500 and revisada_em is not null)
  );

create or replace function public.fn_auditorias_de_atendimento_contato_anonimizado()
  returns trigger
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $$
begin
  update public.auditorias_de_atendimento a
     set resumo = null,
         proxima_mensagem = null,
         achados = '[]'::jsonb,
         criterios = coalesce(
           (select jsonb_agg(jsonb_build_object('criterio', c->>'criterio', 'nota', c->'nota'))
              from jsonb_array_elements(a.criterios) c),
           '[]'::jsonb),
         motivo_da_revisao = case when a.motivo_da_revisao is null then null else '[redigido]' end
   where a.organization_id = new.organization_id
     and a.contact_id = new.id;
  return new;
end$$;

revoke all on function public.fn_auditorias_de_atendimento_contato_anonimizado() from public, anon, authenticated;
