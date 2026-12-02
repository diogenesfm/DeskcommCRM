-- manifest: **Avisos à equipe (fatia 1).** Tabela `equipe_avisos` (o cadastro de funcionários que recebem avisos: nome, telefone, empresa, função, apelido no Quadro de Metas, ativo, arquivado) e anexo opcional no agendamento (`mensagens_agendadas.midia_*`, `como_voz`, `lote_id`). Uma mensagem agendada passa a poder ser só mídia: o texto vira legenda e pode ficar vazio quando há anexo. Leitura do cadastro só para admin da organização; escrita só pelo `service_role`, nas rotas `app/api/v1/equipe-avisos`. Desenho: docs/specs/avisos-e-relatorios-da-equipe.md.

create table if not exists public.equipe_avisos (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  nome             text not null check (length(btrim(nome)) between 1 and 120),
  telefone         text not null check (telefone ~ '^\+[1-9][0-9]{7,14}$'),
  empresa          text check (empresa is null or length(btrim(empresa)) between 1 and 80),
  funcao           text check (funcao is null or length(funcao) <= 160),
  apelido          text check (apelido is null or apelido ~ '^[a-z0-9_-]{1,40}$'),
  ativo            boolean not null default true,
  contact_id       uuid,
  arquivado_em     timestamptz,
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, contact_id)
    references public.contacts (organization_id, id) on delete set null (contact_id)
);

-- Um telefone e um apelido por organização entre os NÃO arquivados: arquivar
-- libera o número para um cadastro novo sem apagar o histórico.
create unique index if not exists equipe_avisos_telefone_unico
  on public.equipe_avisos (organization_id, telefone) where arquivado_em is null;
create unique index if not exists equipe_avisos_apelido_unico
  on public.equipe_avisos (organization_id, apelido) where arquivado_em is null and apelido is not null;

alter table public.equipe_avisos enable row level security;

drop policy if exists equipe_avisos_select on public.equipe_avisos;
create policy equipe_avisos_select on public.equipe_avisos
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) = 'admin'
  );

revoke all on table public.equipe_avisos from public, anon, authenticated;
grant select on table public.equipe_avisos to authenticated;
grant all on table public.equipe_avisos to service_role;

-- Anexo do agendamento. O arquivo mora no bucket `whatsapp-media`, em
-- `<org>/avisos/<uuid>.<ext>`, e é copiado para a pasta da conversa na hora do
-- envio (o envio só aceita caminho da própria conversa).
alter table public.mensagens_agendadas
  add column if not exists midia_path text,
  add column if not exists midia_tipo text,
  add column if not exists midia_mime text,
  add column if not exists midia_nome text,
  add column if not exists midia_tamanho integer,
  add column if not exists como_voz boolean not null default false,
  add column if not exists lote_id uuid;

do $$
begin
  alter table public.mensagens_agendadas drop constraint if exists mensagens_agendadas_body_check;
  alter table public.mensagens_agendadas drop constraint if exists mensagens_agendadas_conteudo_check;
  alter table public.mensagens_agendadas add constraint mensagens_agendadas_conteudo_check
    check (length(btrim(body)) > 0 or midia_path is not null);

  alter table public.mensagens_agendadas drop constraint if exists mensagens_agendadas_midia_check;
  alter table public.mensagens_agendadas add constraint mensagens_agendadas_midia_check
    check (
      (midia_path is null and midia_tipo is null and como_voz = false)
      or (
        midia_path is not null
        and midia_path like organization_id::text || '/avisos/%'
        and midia_tipo in ('image', 'video', 'audio', 'document')
        and (como_voz = false or midia_tipo = 'audio')
      )
    );
end
$$;

create index if not exists idx_mensagens_agendadas_lote
  on public.mensagens_agendadas (organization_id, lote_id) where lote_id is not null;
