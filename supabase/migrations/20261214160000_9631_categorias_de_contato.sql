-- manifest: **Categorias de contato: spam e equipe e parceiros (docs/specs/categorias-de-contato.md).** O CHECK de `contacts.contact_type` (0763) passa a aceitar `cliente | fornecedor | spam | equipe`; `contacts.usuario_da_equipe_id` liga, opcionalmente, um contato de equipe a um usuário do CRM (só identifica, não dá permissão). `conversations.categoria_do_contato` é a CÓPIA da categoria do contato na conversa, mantida por gatilho (contato muda → conversas mudam; conversa nasce ou troca de contato → copia), para lista, contagens, tempo real e notificação filtrarem por uma coluna indexada da própria conversa, sem a lista de ids que a aba Pessoal usa (teto de 500). Sem tabela nova; as cores ficam em `organizations.settings.crm.cores_das_categorias`. Aditiva e idempotente; espelhada no `baseline.sql`. Gate: `tests/invariants/categorias-de-contato.test.ts`.

alter table public.contacts
  drop constraint if exists contacts_contact_type_check;
alter table public.contacts
  add constraint contacts_contact_type_check
    check (contact_type in ('cliente', 'fornecedor', 'spam', 'equipe'));

comment on column public.contacts.contact_type is
  'Categoria do contato: cliente (padrão: leads e pacientes), fornecedor, spam ou equipe (equipe e parceiros). Fora de cliente: a IA não responde, não entra no rodízio, e a conversa sai da Fila (spam vai para a aba Spam; equipe e fornecedor para Parceiros). Copiada em conversations.categoria_do_contato por gatilho. Quem mudou/quando fica em auditoria.';

alter table public.contacts
  add column if not exists usuario_da_equipe_id uuid
    references auth.users(id) on delete set null;

comment on column public.contacts.usuario_da_equipe_id is
  'Usuário do CRM que este contato de equipe é (opcional). Só identifica; não muda permissão nenhuma.';

alter table public.conversations
  add column if not exists categoria_do_contato text not null default 'cliente';

alter table public.conversations
  drop constraint if exists conversations_categoria_do_contato_check;
alter table public.conversations
  add constraint conversations_categoria_do_contato_check
    check (categoria_do_contato in ('cliente', 'fornecedor', 'spam', 'equipe'));

comment on column public.conversations.categoria_do_contato is
  'Cópia de contacts.contact_type, mantida pelos gatilhos da migration 9631. Nunca escrever direto: muda o contato.';

-- As conversas que já existem herdam a categoria do contato (só as que não são cliente).
update public.conversations cv
   set categoria_do_contato = c.contact_type
  from public.contacts c
 where c.id = cv.contact_id
   and c.organization_id = cv.organization_id
   and c.contact_type <> 'cliente'
   and cv.categoria_do_contato is distinct from c.contact_type;

create index if not exists idx_conversations_org_categoria
  on public.conversations (organization_id, categoria_do_contato)
  where categoria_do_contato <> 'cliente';

-- Conversa nasce, ou troca de contato (fusão): copia a categoria do contato.
create or replace function public.fn_conversa_copia_categoria_do_contato()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  select coalesce(c.contact_type, 'cliente')
    into new.categoria_do_contato
    from public.contacts c
   where c.id = new.contact_id
     and c.organization_id = new.organization_id;
  if new.categoria_do_contato is null then
    new.categoria_do_contato := 'cliente';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_conversa_copia_categoria_do_contato on public.conversations;
create trigger trg_conversa_copia_categoria_do_contato
  before insert or update of contact_id on public.conversations
  for each row execute function public.fn_conversa_copia_categoria_do_contato();

-- Contato muda de categoria: todas as conversas dele mudam junto.
create or replace function public.fn_contato_propaga_categoria()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.conversations
     set categoria_do_contato = new.contact_type
   where contact_id = new.id
     and organization_id = new.organization_id
     and categoria_do_contato is distinct from new.contact_type;
  return null;
end;
$$;

drop trigger if exists trg_contato_propaga_categoria on public.contacts;
create trigger trg_contato_propaga_categoria
  after update of contact_type on public.contacts
  for each row
  when (old.contact_type is distinct from new.contact_type)
  execute function public.fn_contato_propaga_categoria();

revoke all on function public.fn_conversa_copia_categoria_do_contato() from public, anon, authenticated;
revoke all on function public.fn_contato_propaga_categoria() from public, anon, authenticated;

notify pgrst, 'reload schema';
