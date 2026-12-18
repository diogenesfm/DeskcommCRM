-- manifest: **Conversa respondida pelo celular sai da Fila.** Coluna nova `conversations.respondida_pelo_celular_em` (o instante da última resposta GENUÍNA dada pelo celular, fora do CRM; nunca o eco de um envio do CRM nem a IA), escrita só por `fn_marcar_respondida_pelo_celular(conversa, instante)` (service_role, guarda o mais novo). Campo calculado `respondida_pelo_celular(conversations)`, exposto pelo PostgREST: verdadeiro quando essa resposta é igual ou posterior à última mensagem do cliente. A aba Fila, o contador dela e a posição na fila pedem `respondida_pelo_celular = false`; quando o cliente escreve de novo a conversa volta sozinha. Nada muda em status, dono ou `awaiting_since`. Espelho TypeScript em `lib/inbox/respondida-pelo-celular.ts`. Aditiva e idempotente; espelhada no `baseline.sql`. Gate: `tests/invariants/respondida-pelo-celular.test.ts`.

alter table public.conversations add column if not exists respondida_pelo_celular_em timestamptz;

comment on column public.conversations.respondida_pelo_celular_em is
  'Instante (sent_at) da última resposta GENUÍNA dada pelo celular, fora do CRM. Escrita só por fn_marcar_respondida_pelo_celular (lib/waha/ingest.ts). Junto com last_inbound_at decide respondida_pelo_celular(c), que tira a conversa da Fila.';

create or replace function public.fn_marcar_respondida_pelo_celular(p_conv uuid, p_at timestamptz)
returns void
language sql
security definer
set search_path = public
as $$
  update public.conversations
     set respondida_pelo_celular_em = greatest(coalesce(respondida_pelo_celular_em, p_at), p_at)
   where id = p_conv
     and respondida_pelo_celular_em is distinct from greatest(coalesce(respondida_pelo_celular_em, p_at), p_at);
$$;

comment on function public.fn_marcar_respondida_pelo_celular(uuid, timestamptz) is
  'Carimba a resposta dada pelo celular (fora do CRM). Guarda o instante mais novo: um lote atrasado do WAHA não volta o carimbo para trás. Só o service_role chama (ingestão do WhatsApp).';

revoke execute on function public.fn_marcar_respondida_pelo_celular(uuid, timestamptz) from public, anon, authenticated;
grant  execute on function public.fn_marcar_respondida_pelo_celular(uuid, timestamptz) to service_role;

create or replace function public.respondida_pelo_celular(public.conversations)
returns boolean
language sql
stable
set search_path = public
as $campo$
  select $1.respondida_pelo_celular_em is not null
     and $1.respondida_pelo_celular_em >= coalesce($1.last_inbound_at, '-infinity'::timestamptz);
$campo$;

comment on function public.respondida_pelo_celular(public.conversations) is
  'Campo calculado exposto pelo PostgREST: a última fala da conversa é uma resposta nossa dada pelo celular? Verdadeiro tira a conversa da Fila. Espelho TypeScript: respondidaPeloCelular (lib/inbox/respondida-pelo-celular.ts).';

revoke execute on function public.respondida_pelo_celular(public.conversations) from public, anon;
grant  execute on function public.respondida_pelo_celular(public.conversations) to authenticated, service_role;

notify pgrst, 'reload schema';
