-- manifest: **Mídia nas mensagens agendadas.** A linha de `mensagens_agendadas` passa a guardar o tipo (texto, imagem, vídeo, documento ou áudio) e o arquivo (link público ou `storage_path` da conversa, com nome e MIME). Texto continua exigindo corpo; mídia pode sair sem legenda. Anonimizar o contato também apaga o arquivo e volta a linha para texto redigido. Abre o agendamento com mídia pelo MCP (`crm_schedule_message`).
--
-- 9516 — MÍDIA NAS MENSAGENS AGENDADAS.
--
-- Até aqui o agendamento era só texto (#3118). O cron encaminha pelo mesmo
-- `sendMessageHandler` do Inbox, que já sabe mandar mídia: basta a linha
-- guardar o que o envio precisa.
--
-- O arquivo NÃO é copiado aqui: ou é um link público (o gateway baixa na hora
-- do envio, então o link precisa continuar no ar até lá), ou é um
-- `storage_path` já subido para a conversa (a posse é conferida no envio).
--
-- Reaplicável: `if not exists`, `drop ... if exists`.

alter table public.mensagens_agendadas
  add column if not exists tipo text not null default 'text',
  add column if not exists media_url text,
  add column if not exists media_storage_path text,
  add column if not exists media_filename text,
  add column if not exists media_mime text;

-- As trocas de restrição vão num único bloco DO: ou todas entram, ou nenhuma.
do $$
begin
  alter table public.mensagens_agendadas drop constraint if exists mensagens_agendadas_tipo_check;
  alter table public.mensagens_agendadas add constraint mensagens_agendadas_tipo_check
    check (tipo in ('text', 'image', 'video', 'document', 'audio'));

  -- Mídia sem arquivo não é mídia.
  alter table public.mensagens_agendadas drop constraint if exists mensagens_agendadas_midia_check;
  alter table public.mensagens_agendadas add constraint mensagens_agendadas_midia_check
    check (tipo = 'text' or media_url is not null or media_storage_path is not null);

  -- O corpo vazio passa a valer só para mídia (foto sem legenda). Texto continua
  -- exigindo conteúdo, como na 9336.
  alter table public.mensagens_agendadas drop constraint if exists mensagens_agendadas_body_check;
  alter table public.mensagens_agendadas add constraint mensagens_agendadas_body_check
    check (tipo <> 'text' or length(btrim(body)) > 0);
end$$;

-- LGPD: a anonimização também apaga o arquivo. A linha volta a ser texto, senão
-- a restrição de mídia recusaria apagar o link.
create or replace function public.fn_mensagens_agendadas_contato_anonimizado()
  returns trigger
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $$
begin
  update public.mensagens_agendadas
     set body = '[redigido]',
         title = null,
         tipo = 'text',
         media_url = null,
         media_storage_path = null,
         media_filename = null,
         media_mime = null,
         status = case when status = 'agendada' then 'cancelada' else status end,
         motivo = case when status = 'agendada' then 'contato_anonimizado' else motivo end,
         claimed_until = null,
         updated_at = now()
   where organization_id = new.organization_id
     and contact_id = new.id;
  return new;
end$$;

revoke all on function public.fn_mensagens_agendadas_contato_anonimizado() from public, anon, authenticated;
