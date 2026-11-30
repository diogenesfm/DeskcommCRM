-- manifest: **Foto do usuário enviada do computador ou do celular.** Bucket `user-photos`, PÚBLICO como o `brand-logos` (a foto aparece num `<img>` em toda tela, e URL assinada venceria sozinha), com teto de 256 KB e só PNG ou JPG. NENHUMA policy em `storage.objects` para ele: só o `service_role` escreve, pela rota `app/api/v1/me/foto`, depois de sessão, teto, farejador de bytes e antivírus. Caminho `<user_id>/<uuid>.<png|jpg>`, não enumerável. O ponteiro mora no `user_metadata` (`avatar_path`), como o `avatar_url` que já existia. Gate: tests/invariants/foto-do-usuario.test.ts. Desenho: docs/specs/foto-do-usuario.md.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('user-photos', 'user-photos', true, 262144, array['image/png', 'image/jpeg'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- NENHUMA policy em `storage.objects` para `user-photos`, de propósito: leitura
-- pelo endpoint público do bucket; escrita e remoção só pelo `service_role`.
