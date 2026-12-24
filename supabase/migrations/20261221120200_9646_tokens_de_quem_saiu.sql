-- manifest: **Quem perde o acesso à empresa perde os tokens que criou.** O token de API (e o do conector do Claude/ChatGPT) seguia valendo depois da remoção do membro. Gatilho em `user_organizations.revoked_at`: vale para todo caminho de remoção, não só a rota da Equipe. Ficam de fora o token de módulo, o do turno da IA e o de integração emitido pela plataforma. Não mexe em token de quem já tinha saído antes desta migration. Reaplicável. Gate: tests/invariants/acesso-a-dados-de-clientes.test.ts.

create or replace function public.fn_revogar_tokens_de_quem_saiu()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $f$
begin
  update public.api_tokens t
     set revoked_at = new.revoked_at,
         revoked_by = auth.uid()
   where t.organization_id = new.organization_id
     and t.created_by = new.user_id
     and t.revoked_at is null
     -- Não são da pessoa: o token do módulo segue a ativação do módulo; o do turno
     -- da IA dura minutos; o de integração foi emitido pela plataforma ao parceiro.
     and t.extension_installation_id is null
     and not exists (
       select 1 from jsonb_array_elements_text(
         case when jsonb_typeof(t.scopes) = 'array' then t.scopes else '[]'::jsonb end) as e(escopo)
        where e.escopo like 'agent\_run:%' or e.escopo like 'integration:%'
     );
  return null;
end $f$;
revoke execute on function public.fn_revogar_tokens_de_quem_saiu() from public, anon, authenticated, service_role;

drop trigger if exists trg_revogar_tokens_de_quem_saiu on public.user_organizations;
create trigger trg_revogar_tokens_de_quem_saiu
  after update of revoked_at on public.user_organizations
  for each row
  when (old.revoked_at is null and new.revoked_at is not null)
  execute function public.fn_revogar_tokens_de_quem_saiu();

notify pgrst, 'reload schema';
