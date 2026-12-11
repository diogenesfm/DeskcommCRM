-- manifest: **A auditoria do atendimento some com o contato anonimizado (LGPD).** Na virada de `contacts.is_anonymized` (a porta por onde os dois caminhos de anonimização passam), `fn_auditorias_de_atendimento_contato_anonimizado` apaga `resumo`, `proxima_mensagem` e `achados` das auditorias daquele contato: são textos que o Claude escreve SOBRE a conversa e costumam nomear a pessoa e citar o que ela disse. Nota, semana, primeira resposta e atendente ficam: são a medida do atendimento, sem texto do cliente. Reaplicável.

create or replace function public.fn_auditorias_de_atendimento_contato_anonimizado()
  returns trigger
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $$
begin
  update public.auditorias_de_atendimento
     set resumo = null,
         proxima_mensagem = null,
         achados = '[]'::jsonb
   where organization_id = new.organization_id
     and contact_id = new.id;
  return new;
end$$;

revoke all on function public.fn_auditorias_de_atendimento_contato_anonimizado() from public, anon, authenticated;

drop trigger if exists trg_contacts_anonimizado_auditorias_de_atendimento on public.contacts;
create trigger trg_contacts_anonimizado_auditorias_de_atendimento
  after update of is_anonymized on public.contacts
  for each row
  when (new.is_anonymized = true and coalesce(old.is_anonymized, false) = false)
  execute function public.fn_auditorias_de_atendimento_contato_anonimizado();
