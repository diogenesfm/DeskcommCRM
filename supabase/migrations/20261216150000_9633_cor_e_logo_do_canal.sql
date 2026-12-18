-- manifest: **Cor e logo de cada canal na lista de conversas.** Duas colunas novas em `channel_sessions`: `cor` (só `#RRGGBB`, conferido por CHECK, porque o valor vira CSS na tela) e `logo_caminho` (caminho no bucket, nunca URL pronta). Bucket `channel-logos`, PÚBLICO como `brand-logos` e `user-photos` (o logo aparece num `<img>` em toda linha da lista), com teto de 256 KB e só PNG ou JPG. NENHUMA policy em `storage.objects` para ele: só o `service_role` escreve, pela rota `app/api/v1/channel-sessions/[id]/logo`, depois de papel, teto, farejador de bytes e antivírus. Caminho `<organization_id>/<channel_session_id>/<uuid>.<png|jpg>`. As policies de `channel_sessions` não mudam: só administrador altera. Desenho: docs/specs/cor-e-logo-do-canal.md.

alter table public.channel_sessions add column if not exists cor text;
alter table public.channel_sessions add column if not exists logo_caminho text;

-- Valor fora da forma nunca existiu (coluna nova), mas a limpeza vem antes da
-- constraint para o apêndice do baseline poder rodar de novo sem quebrar.
update public.channel_sessions set cor = null where cor is not null and cor !~ '^#[0-9a-fA-F]{6}$';

alter table public.channel_sessions drop constraint if exists channel_sessions_cor_hex;
alter table public.channel_sessions
  add constraint channel_sessions_cor_hex check (cor is null or cor ~ '^#[0-9a-fA-F]{6}$');

comment on column public.channel_sessions.cor is
  'Cor do canal na lista de conversas (#RRGGBB) ou null para o visual de sempre. Escrita por PATCH /api/v1/channel-sessions/[id]/aparencia.';
comment on column public.channel_sessions.logo_caminho is
  'Caminho do logo do canal no bucket channel-logos (<org>/<canal>/<uuid>.<png|jpg>) ou null. Escrito por /api/v1/channel-sessions/[id]/logo.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('channel-logos', 'channel-logos', true, 262144, array['image/png', 'image/jpeg'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- NENHUMA policy em `storage.objects` para `channel-logos`, de propósito:
-- leitura pelo endpoint público do bucket; escrita e remoção só pelo `service_role`.

notify pgrst, 'reload schema';
