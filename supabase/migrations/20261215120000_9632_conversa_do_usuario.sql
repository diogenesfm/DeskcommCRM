-- manifest: **Menu do botão direito na lista de conversas.** `conversa_do_usuario` guarda, por pessoa, o que só vale para ela numa conversa: `silenciada_ate` (silenciar notificações por 8 horas, 1 semana ou sempre, `infinity`) e `favorita_em` (conversa favorita, com filtro "Favoritas" na Inbox). `fn_limpar_conversa` oculta no CRM as mensagens recebidas da conversa ("Limpar conversa") e desfaz só o que ela ocultou. Leitura pela sessão só da própria linha; escrita só pelo `service_role` (rotas da API).

create table if not exists public.conversa_do_usuario (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  silenciada_ate   timestamptz,
  favorita_em      timestamptz,
  atualizado_em    timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists idx_conversa_do_usuario_favoritas
  on public.conversa_do_usuario (organization_id, user_id) where favorita_em is not null;
create index if not exists idx_conversa_do_usuario_silenciadas
  on public.conversa_do_usuario (conversation_id) where silenciada_ate is not null;

alter table public.conversa_do_usuario enable row level security;

drop policy if exists conversa_do_usuario_select on public.conversa_do_usuario;
create policy conversa_do_usuario_select on public.conversa_do_usuario
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and user_id = auth.uid()
  );

revoke all on table public.conversa_do_usuario from public, anon, authenticated;
grant select on table public.conversa_do_usuario to authenticated;
grant all on table public.conversa_do_usuario to service_role;

comment on table public.conversa_do_usuario is
  'O que vale só para uma pessoa numa conversa: silenciar notificações (silenciada_ate; infinity = sempre) e favorita (favorita_em). Escrita pelas rotas /silenciar e /favorita.';

-- Limpar conversa (menu do botão direito): oculta no CRM, para toda a equipe, as
-- mensagens RECEBIDAS e não apagadas que existem agora (a mesma regra do "Ocultar
-- no CRM" por mensagem), marcando-as com `crm_hidden_pela_limpeza`; desfazer
-- devolve só essas. Nada é apagado. Chamada pela rota /limpar (gerente), com o
-- service_role. Devolve quantas mensagens mudou.
create or replace function public.fn_limpar_conversa(
  p_organization_id uuid,
  p_conversation_id uuid,
  p_user_id uuid,
  p_desfazer boolean default false
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_n integer;
begin
  if p_desfazer then
    update public.messages
       set metadata = metadata - 'crm_hidden_at' - 'crm_hidden_by' - 'crm_hidden_pela_limpeza'
     where organization_id = p_organization_id
       and conversation_id = p_conversation_id
       and metadata ? 'crm_hidden_pela_limpeza';
    get diagnostics v_n = row_count;
    update public.conversations
       set metadata = metadata - 'crm_limpa_em'
     where id = p_conversation_id and organization_id = p_organization_id;
  else
    update public.messages
       set metadata = metadata || jsonb_build_object(
             'crm_hidden_at', now(),
             'crm_hidden_by', p_user_id,
             'crm_hidden_pela_limpeza', true)
     where organization_id = p_organization_id
       and conversation_id = p_conversation_id
       and direction = 'inbound'
       and revoked_at is null
       and not (metadata ? 'crm_hidden_at');
    get diagnostics v_n = row_count;
    update public.conversations
       set metadata = metadata || jsonb_build_object('crm_limpa_em', now())
     where id = p_conversation_id and organization_id = p_organization_id;
  end if;
  return v_n;
end;
$fn$;

revoke all on function public.fn_limpar_conversa(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.fn_limpar_conversa(uuid, uuid, uuid, boolean) to service_role;

notify pgrst, 'reload schema';
