-- 9649 — busca em todas as mensagens (docs/specs/busca-em-mensagens.md).
-- manifest: **A busca acha mensagem de qualquer data.** Índice de trigrama em `lower(f_unaccent(messages.body))` e `fn_mensagens_da_busca`, que devolve só ids (mais novo primeiro, paginável) das mensagens não apagadas, não ocultas e que não são reação. EXECUTE só para o service role: aberta à sessão, a função responderia se uma palavra existe em conversa que a pessoa não pode ver. Quem decide o que aparece é a RLS, na leitura que a rota faz com a sessão. Índice de expressão, e não coluna gerada, para não reescrever a tabela.

create index if not exists idx_messages_corpo_sem_acento_trgm
  on public.messages using gin (lower(public.f_unaccent(body)) public.gin_trgm_ops)
  where body is not null;

create or replace function public.fn_mensagens_da_busca(
  p_org uuid,
  -- A maior palavra, já em padrão de LIKE: é ela que usa o índice (`like all` não usa).
  p_principal text,
  -- Todas as palavras, em padrão de LIKE.
  p_padroes text[],
  p_conversa uuid default null,
  -- As conexões em que procurar; null = sem esse corte (busca dentro de uma conversa).
  p_canais uuid[] default null,
  p_antes timestamptz default null,
  p_antes_id uuid default null,
  p_limite integer default 100
) returns table (message_id uuid, sent_at timestamptz)
language plpgsql stable
set search_path = ''
-- Cada chamada planeja com os valores dela: a busca em uma conversa anda pelo
-- índice da conversa, e a geral pelo de trigrama. Um plano genérico não escolhe.
set plan_cache_mode = 'force_custom_plan'
as $$
begin
  return query
  select m.id, m.sent_at
    from public.messages m
   where m.organization_id = p_org
     and m.body is not null
     and lower(public.f_unaccent(m.body)) like p_principal
     and lower(public.f_unaccent(m.body)) like all (p_padroes)
     and (p_conversa is null or m.conversation_id = p_conversa)
     and (p_canais is null or m.channel_session_id = any (p_canais))
     and m.revoked_at is null
     and m.type <> 'reaction'
     and m.metadata->>'crm_hidden_at' is null
     and (p_antes is null or (m.sent_at, m.id) < (p_antes, p_antes_id))
   order by m.sent_at desc, m.id desc
   limit greatest(1, least(coalesce(p_limite, 100), 200));
end;
$$;

revoke execute on function public.fn_mensagens_da_busca(uuid, text, text[], uuid, uuid[], timestamptz, uuid, integer) from public, anon, authenticated;
grant execute on function public.fn_mensagens_da_busca(uuid, text, text[], uuid, uuid[], timestamptz, uuid, integer) to service_role;

notify pgrst, 'reload schema';
