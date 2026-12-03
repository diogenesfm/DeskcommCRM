-- manifest: **Sincronizar com o WhatsApp e catálogo da Meta.** `importacoes_de_historico.chat_id` (importação de UMA conversa, botão Sincronizar), `conversations.etiquetas_do_whatsapp` (as etiquetas do WhatsApp Business na última leitura; só elas a sincronização troca) e `catalog_feed_sources` com `formato = 'meta'` (`meta_catalog_id` e token cifrado AES-GCM, check `catalog_feed_sources_meta_completa`). Sem tabela nova. Desenho: docs/specs/sincronizar-whatsapp-e-catalogo-meta.md.
-- 9519 — Sincronizar com o WhatsApp (por conversa e etiquetas) e catálogo da Meta.
--
-- (A) `importacoes_de_historico.chat_id`: a importação de UMA conversa. Com ele
--     preenchido, a rodada anda só aquele chat (botão "Sincronizar" da
--     conversa); nulo é a importação do número inteiro, como sempre.
-- (B) `conversations.etiquetas_do_whatsapp`: os nomes das etiquetas que o
--     WhatsApp Business tem no chat, na última leitura. Servem para saber quais
--     `tags` da conversa vieram de lá: a sincronização troca só essas e nunca
--     mexe nas etiquetas criadas no CRM.
-- (C) `catalog_feed_sources`: fonte `formato = 'meta'` (catálogo do Gerenciador
--     de Comércio, o mesmo do WhatsApp Business). O token fica cifrado
--     (AES-GCM, `lib/crypto/aes_gcm.ts`) e nunca volta para a tela.

alter table public.importacoes_de_historico
  add column if not exists chat_id text;

comment on column public.importacoes_de_historico.chat_id is
  'Importação de UMA conversa (botão Sincronizar). Nulo = o número inteiro.';

alter table public.conversations
  add column if not exists etiquetas_do_whatsapp text[] not null default '{}'::text[];

comment on column public.conversations.etiquetas_do_whatsapp is
  'Etiquetas do WhatsApp Business no chat, na última sincronização. Só estas tags a sincronização troca.';

alter table public.catalog_feed_sources
  add column if not exists meta_catalog_id text,
  add column if not exists meta_token_cifrado bytea,
  add column if not exists meta_token_iv bytea,
  add column if not exists meta_token_tag bytea,
  add column if not exists meta_token_last4 text;

alter table public.catalog_feed_sources
  drop constraint if exists catalog_feed_sources_meta_completa;
alter table public.catalog_feed_sources
  add constraint catalog_feed_sources_meta_completa check (
    formato <> 'meta'
    or (meta_catalog_id ~ '^[0-9]{5,30}$'
        and meta_token_cifrado is not null
        and meta_token_iv is not null
        and meta_token_tag is not null)
  );

-- O token só é gravado e decifrado no servidor (cliente admin); a tela lê só
-- `meta_catalog_id` e `meta_token_last4`. A cifra usa a chave da instalação, que
-- não sai do servidor: a linha cifrada sozinha não revela o token.

notify pgrst, 'reload schema';
