-- manifest: **Código de verificação pendente fecha os dados também no banco.** As rotas com `requireRole` já recusavam a sessão que tem fator cadastrado e não confirmou o código; a leitura direta em `/rest/v1`, no Realtime e no Storage não. Política RESTRITIVA `mfa_confirmado` em toda tabela com `organization_id` que `authenticated` alcança (menos `user_organizations`, lida pelo login) e em `storage.objects`, com a mesma `fn_session_mfa_proven` das rotas: quem não tem fator, provou o código ou usa dispositivo confiável não nota nada. `decrypt_cpf` e `fn_contatos_da_busca` ignoram a RLS e ganham a conferência no corpo. Tabela de módulo recebe a trava por `fn_proteger_modulo_provisionado`. Reaplicável. Gate: tests/invariants/acesso-a-dados-de-clientes.test.ts.

-- Uma política RESTRITIVA por tabela de empresa que a sessão alcança: soma-se às
-- permissivas, nunca abre nada. `(select ...)` vira InitPlan: uma conta por
-- consulta, não por linha. De fora só `user_organizations`, que o login lê ANTES
-- do código para saber de que empresa a pessoa é (`organizations` não tem
-- `organization_id` e também fica de fora, pelo mesmo motivo).
create or replace function public.fn_aplicar_trava_de_mfa()
returns void
language plpgsql
set search_path = public
as $f$
declare r record;
begin
  for r in
    select c.oid, c.relname
      from pg_class c
     where c.relnamespace = 'public'::regnamespace
       and c.relkind in ('r', 'p')
       and c.relrowsecurity
       and c.relname <> 'user_organizations'
       and exists (select 1 from pg_attribute a
                    where a.attrelid = c.oid and a.attname = 'organization_id' and not a.attisdropped)
  loop
    execute format('drop policy if exists mfa_confirmado on public.%I', r.relname);
    -- Tabela só do servidor segue com ZERO políticas (o contrato da 0274).
    if has_table_privilege('authenticated', r.oid, 'select, insert, update, delete') then
      execute format(
        'create policy mfa_confirmado on public.%I as restrictive for all to authenticated '
        'using ((select public.fn_session_mfa_proven())) with check ((select public.fn_session_mfa_proven()))',
        r.relname);
    end if;
  end loop;
end $f$;
revoke execute on function public.fn_aplicar_trava_de_mfa() from public, anon, authenticated, service_role;

-- Tabela de módulo nasce depois, na instalação do módulo: a mesma rotina que já
-- põe as outras travas nela põe esta.
create or replace function public.fn_proteger_modulo_provisionado()
returns void
language plpgsql
set search_path to 'public'
as $function$
begin
  perform public.fn_proteger_tabelas_de_organizacao();
  perform public.fn_aplicar_travas_de_suporte();
  perform public.fn_aplicar_trava_de_mfa();
end $function$;
revoke execute on function public.fn_proteger_modulo_provisionado() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.decrypt_cpf(p_contact_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'extensions', 'pg_temp'
AS $$
declare
  v_cipher bytea;
  v_org    uuid;
begin
  -- (9644) Sessão com fator cadastrado e código não confirmado não abre CPF.
  if auth.uid() is not null and not public.fn_session_mfa_proven() then
    raise exception 'mfa_required' using errcode = '42501';
  end if;

  select cpf_encrypted, organization_id into v_cipher, v_org
    from public.contacts where id = p_contact_id;

  -- Guardas na MESMA ordem da 0240 (#754): null, depois o piso medido, depois a
  -- cara de pacote PGP, e só então decifra — `get_byte` em bytea vazio estoura.
  -- `contacts.cpf_encrypted` é nullable (não há linha de enfeite), mas cifra nova
  -- carrega guarda nova: é o que a catraca `credencial-de-enfeite` cobra.
  if v_cipher is null then return null; end if;
  if octet_length(v_cipher) < 66 then
    raise exception 'cpf_ciphertext_invalido';
  end if;
  if get_byte(v_cipher, 0) < 128 then
    raise exception 'cpf_ciphertext_invalido';
  end if;

  -- Tenancy: só quem pertence à organização do contato (ou o poder de
  -- plataforma com `scope = 'full'` e a sessão confirmada — ver a 0762).
  -- `fn_user_org_ids()` devolve SETOF uuid — a spec 02 escrevia
  -- `x.organization_id`, que não compila contra a assinatura real.
  if not exists (
    select 1 from public.fn_user_org_ids() o where o = v_org
  ) and not public.fn_is_platform_admin_full() then
    raise exception 'forbidden_org';
  end if;

  -- Papel: a mesma régua de getContactHandler (manager+), conferida também
  -- dentro da função, como fazem as funções irmãs.
  if not public.fn_role_at_least(v_org, 'manager') and not public.fn_is_platform_admin_full() then
    raise exception 'forbidden_role';
  end if;

  -- Audit antes do plaintext: decrypt sem rastro é decrypt que a LGPD não vê.
  insert into public.api_audit_log
    (organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values
    (v_org, auth.uid(), 'contact.cpf_decrypted', 'contact', p_contact_id,
     jsonb_build_object('purpose', current_setting('app.decrypt_purpose', true)));

  return pgp_sym_decrypt(v_cipher, private.fn_cpf_key());
end$$;

revoke execute on function public.decrypt_cpf(uuid) from public, anon;
grant execute on function public.decrypt_cpf(uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.decrypt_cpf(p_contact_id uuid, p_purpose text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'extensions', 'pg_temp'
AS $$
declare
  v_cipher bytea;
  v_org    uuid;
begin
  -- (9644) Sessão com fator cadastrado e código não confirmado não abre CPF.
  if auth.uid() is not null and not public.fn_session_mfa_proven() then
    raise exception 'mfa_required' using errcode = '42501';
  end if;

  select cpf_encrypted, organization_id into v_cipher, v_org
    from public.contacts where id = p_contact_id;

  -- Guardas na MESMA ordem da 0240 (#754): null, depois o piso medido, depois a
  -- cara de pacote PGP, e só então decifra — `get_byte` em bytea vazio estoura.
  -- `contacts.cpf_encrypted` é nullable (não há linha de enfeite), mas cifra nova
  -- carrega guarda nova: é o que a catraca `credencial-de-enfeite` cobra.
  if v_cipher is null then return null; end if;
  if octet_length(v_cipher) < 66 then
    raise exception 'cpf_ciphertext_invalido';
  end if;
  if get_byte(v_cipher, 0) < 128 then
    raise exception 'cpf_ciphertext_invalido';
  end if;

  -- Tenancy: só quem pertence à organização do contato (ou o poder de
  -- plataforma com `scope = 'full'` e a sessão confirmada — ver a 0762).
  -- `fn_user_org_ids()` devolve SETOF uuid — a spec 02 escrevia
  -- `x.organization_id`, que não compila contra a assinatura real.
  if not exists (
    select 1 from public.fn_user_org_ids() o where o = v_org
  ) and not public.fn_is_platform_admin_full() then
    raise exception 'forbidden_org';
  end if;

  -- Papel: a mesma régua de getContactHandler (manager+), conferida também
  -- dentro da função, como fazem as funções irmãs.
  if not public.fn_role_at_least(v_org, 'manager') and not public.fn_is_platform_admin_full() then
    raise exception 'forbidden_role';
  end if;

  -- Audit antes do plaintext: decrypt sem rastro é decrypt que a LGPD não vê.
  -- (9423) O parâmetro VENCE o GUC: quem chama pelo PostgREST não tem como fixar
  -- `app.decrypt_purpose` na transação da chamada.
  insert into public.api_audit_log
    (organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values
    (v_org, auth.uid(), 'contact.cpf_decrypted', 'contact', p_contact_id,
     jsonb_build_object('purpose', coalesce(p_purpose, current_setting('app.decrypt_purpose', true))));

  return pgp_sym_decrypt(v_cipher, private.fn_cpf_key());
end$$;

revoke execute on function public.decrypt_cpf(uuid, text) from public, anon;
grant execute on function public.decrypt_cpf(uuid, text) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_contatos_da_busca(p_org uuid, p_termo text DEFAULT NULL::text, p_digitos text[] DEFAULT NULL::text[], p_limite integer DEFAULT 120, p_pessoal boolean DEFAULT false, p_dono uuid DEFAULT NULL::uuid)
 RETURNS TABLE(contact_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_digitos text[] := coalesce(p_digitos, '{}'::text[]);
  v_variante text;
  v_limite integer := greatest(1, least(coalesce(p_limite, 120), 500));
  v_achados uuid[] := '{}'::uuid[];
  v_ids uuid[];
  v_pessoal boolean := coalesce(p_pessoal, false);
begin
  if p_org is null then
    return;
  end if;
  -- Pertencer à organização é condição de ENTRADA, não filtro de saída: quem
  -- tem sessão e não é membro não recebe linha nenhuma (fail closed). A
  -- visibilidade fina (setor, responsável, plataforma) continua sendo a da
  -- política, na leitura final do handler. Sem `auth.uid()` a chamada vem do
  -- servidor (service role, worker, turno do agente), que já bypassa RLS em
  -- todo o schema — é a régua de `fn_conversation_assign`, e gatear aqui
  -- quebraria o MCP sem fechar nada que já não estivesse aberto.
  if auth.uid() is not null and p_org not in (select public.fn_user_org_ids()) then
    return;
  end if;
  -- (9644) Idem para a sessão que ainda deve o código de verificação: esta
  -- função ignora a RLS, então a trava das tabelas não a alcança.
  if auth.uid() is not null and not public.fn_session_mfa_proven() then
    return;
  end if;
  if coalesce(p_termo, '') = '' and cardinality(v_digitos) = 0 then
    return;
  end if;

  -- ─── 1. NOME E TELEFONE PRINCIPAL, NUM `or` SÓ ────────────────────────────
  --
  -- Os dois braços têm índice de trigrama (busca_sem_acento desde a 9098,
  -- phone_number nesta migration), e é isso que transforma o `or` num
  -- `BitmapOr`. Um braço sem índice derrubaria o plano inteiro de volta para a
  -- varredura da organização — foi o que aconteceu com a primeira versão desta
  -- função, que testava as variantes de telefone com `exists (select … unnest)`
  -- (medido: `Rows Removed by Filter: 40000` mesmo com os índices no lugar).
  -- Por isso cada variante de telefone virou um comando PRÓPRIO, abaixo.
  if coalesce(p_termo, '') <> '' then
    v_ids := array(
      select c.id
        from public.contacts c
       where c.organization_id = p_org
         and c.is_anonymized = false
         and c.is_personal = v_pessoal
         and (p_dono is null or c.personal_owner_user_id = p_dono)
         and (
           c.busca_sem_acento like '%' || p_termo || '%'
           or c.phone_number ilike '%' || p_termo || '%'
         )
       limit v_limite
    );
    v_achados := v_ids;
  end if;

  -- ─── 2. VARIANTES DE TELEFONE, UMA CONSULTA POR VARIANTE ──────────────────
  --
  -- O handler manda uma variante por vez (`p_digitos`), mas o formato admite
  -- mais de uma. Elas são alternativas na MESMA coluna, então viram comandos
  -- separados em vez de um `or` com um braço que o índice não alcança.
  for v_variante in select distinct x from unnest(v_digitos) as d(x) where x <> '' loop
    v_achados := v_achados || array(
      select c.id
        from public.contacts c
       where c.organization_id = p_org
         and c.is_anonymized = false
         and c.is_personal = v_pessoal
         and (p_dono is null or c.personal_owner_user_id = p_dono)
         and c.phone_number like '%' || v_variante || '%'
       limit v_limite
    );
    v_achados := v_achados || array(
      select c.id
        from public.contact_phones cp
        join public.contacts c on c.id = cp.contact_id
       where cp.organization_id = p_org
         and c.organization_id = p_org
         and c.is_anonymized = false
         and c.is_personal = v_pessoal
         and (p_dono is null or c.personal_owner_user_id = p_dono)
         and c.is_merged_into is null
         and cp.phone_number like '%' || v_variante || '%'
       limit v_limite
    );
  end loop;

  return query select distinct a.id from unnest(v_achados) as a(id) limit v_limite;
end;
$function$;

revoke execute on function public.fn_contatos_da_busca(uuid, text, text[], integer, boolean, uuid) from public, anon;
grant execute on function public.fn_contatos_da_busca(uuid, text, text[], integer, boolean, uuid) to authenticated, service_role;

do $f$ begin perform public.fn_aplicar_trava_de_mfa(); end $f$;

do $f$ begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists mfa_confirmado on storage.objects;
    create policy mfa_confirmado on storage.objects as restrictive for all to authenticated
      using ((select public.fn_session_mfa_proven()))
      with check ((select public.fn_session_mfa_proven()));
  end if;
end $f$;

notify pgrst, 'reload schema';
