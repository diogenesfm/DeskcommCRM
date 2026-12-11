-- manifest: **Melhorias da Inbox (dez/2026).** `conversations.fixada_em` (conversa fixada no topo da lista, para os grupos do time), `conversations.grupo_de_gestao` (a conversa de grupo é um "Grupo de gestão": categoria própria na Inbox e leitura/escrita pelo MCP), `channel_sessions.grupos_automaticos` (grupo novo do número entra sozinho na Inbox), `assinaturas_temporarias` (o atendente assina por 1 hora com o nome alternativo da organização numa conversa; cada uso fica registrado e o admin vê o histórico) e `figurinhas_favoritas` (figurinhas salvas por pessoa, no bucket `whatsapp-media`). Leitura pela sessão: a assinatura temporária para quem usou e para o admin, a figurinha para a dona; escrita só pelo `service_role` (rotas da API).

alter table public.conversations
  add column if not exists fixada_em timestamptz;
create index if not exists idx_conversations_fixadas
  on public.conversations (organization_id, fixada_em desc) where fixada_em is not null;

alter table public.conversations
  add column if not exists grupo_de_gestao boolean not null default false;
create index if not exists idx_conversations_grupos_de_gestao
  on public.conversations (organization_id) where grupo_de_gestao;

alter table public.channel_sessions
  add column if not exists grupos_automaticos boolean not null default false;

create table if not exists public.assinaturas_temporarias (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  nome             text not null check (length(nome) between 1 and 120),
  inicio           timestamptz not null default now(),
  expira_em        timestamptz not null,
  encerrada_em     timestamptz,
  created_at       timestamptz not null default now(),
  check (expira_em > inicio)
);
create index if not exists idx_assinaturas_temporarias_ativas
  on public.assinaturas_temporarias (organization_id, conversation_id, user_id, expira_em desc);
create index if not exists idx_assinaturas_temporarias_log
  on public.assinaturas_temporarias (organization_id, inicio desc);

create table if not exists public.figurinhas_favoritas (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  storage_path     text not null check (length(storage_path) between 1 and 512),
  mime             text not null default 'image/webp' check (length(mime) between 1 and 160),
  created_at       timestamptz not null default now(),
  unique (organization_id, user_id, storage_path)
);
create index if not exists idx_figurinhas_favoritas_dono
  on public.figurinhas_favoritas (organization_id, user_id, created_at desc);

alter table public.assinaturas_temporarias enable row level security;
alter table public.figurinhas_favoritas enable row level security;

drop policy if exists assinaturas_temporarias_select on public.assinaturas_temporarias;
create policy assinaturas_temporarias_select on public.assinaturas_temporarias
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and (user_id = auth.uid() or public.fn_user_role_in_org(organization_id) = 'admin')
  );

drop policy if exists figurinhas_favoritas_select on public.figurinhas_favoritas;
create policy figurinhas_favoritas_select on public.figurinhas_favoritas
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and user_id = auth.uid()
  );

revoke all on table public.assinaturas_temporarias from public, anon, authenticated;
revoke all on table public.figurinhas_favoritas from public, anon, authenticated;
grant select on table public.assinaturas_temporarias to authenticated;
grant select on table public.figurinhas_favoritas to authenticated;
grant all on table public.assinaturas_temporarias to service_role;
grant all on table public.figurinhas_favoritas to service_role;
