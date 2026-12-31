-- manifest: **Mensagem agendada com vários anexos e com novas tentativas.** `mensagens_agendadas.anexos_extras` guarda do 2º ao 10º anexo (o 1º segue em `midia_*`). `tentativas` e `nova_tentativa_em` marcam a repetição automática (até 2, com 3 minutos de espera) do envio que falhou; a coluna `scheduled_at` não muda, porque é a identidade da ocorrência. Anonimizar o contato passa a apagar também os nomes dos anexos e a nova tentativa marcada.

alter table public.mensagens_agendadas
  add column if not exists anexos_extras jsonb not null default '[]'::jsonb,
  add column if not exists tentativas smallint not null default 0,
  add column if not exists nova_tentativa_em timestamptz;

alter table public.mensagens_agendadas drop constraint if exists mensagens_agendadas_anexos_extras_check;
alter table public.mensagens_agendadas add constraint mensagens_agendadas_anexos_extras_check
  check (
    case when jsonb_typeof(anexos_extras) = 'array'
      then jsonb_array_length(anexos_extras) <= 9
           and (midia_path is not null or jsonb_array_length(anexos_extras) = 0)
      else false
    end
  );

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
         midia_nome = null,
         anexos_extras = '[]'::jsonb,
         nova_tentativa_em = null,
         status = case when status = 'agendada' then 'cancelada' else status end,
         motivo = case when status = 'agendada' then 'contato_anonimizado' else motivo end,
         claimed_until = null,
         updated_at = now()
   where organization_id = new.organization_id
     and contact_id = new.id;
  return new;
end$$;

revoke all on function public.fn_mensagens_agendadas_contato_anonimizado() from public, anon, authenticated;

notify pgrst, 'reload schema';
