-- manifest: **"Somente leitura" não grava dado de cliente pelo banco, e a exportação da LGPD é só do Administrador.** As políticas de escrita de contatos, mensagens, linha do tempo e afins pediam só pertencer à empresa; o cargo era conferido na API. Políticas RESTRITIVAS `escrita_exige_atendente_*` (agent para cima, ou plataforma com escopo total) somam-se às atuais, sem reescrevê-las. No Storage, `lgpd_exports_so_admin` limita o balde `lgpd-exports` ao Administrador da empresa e tira a escrita da sessão; o download da tela é URL assinada pelo servidor e não muda. Reaplicável. Gate: tests/invariants/acesso-a-dados-de-clientes.test.ts.

do $f$
declare
  t text;
  -- A lista de empresas em que a pessoa é ao menos Atendente sai de uma subconsulta
  -- sem argumento de linha: uma conta por comando, não por linha.
  regra constant text := '(organization_id in (select o from public.fn_user_org_ids() as o where public.fn_role_at_least(o, ''agent''))
        or (select public.fn_is_platform_admin_full()))';
begin
  foreach t in array array[
    'contacts',
    'messages',
    'contact_field_proposals',
    'crm_lead_activities',
    'crm_lead_links',
    'crm_lead_reactivations',
    'crm_lead_risk_states',
    'crm_lead_scores',
    'demandas',
    'demanda_conversas',
    'lead_checkpoints',
    'lead_notes',
    'lead_state',
    'lead_state_transitions',
    'orders'
  ] loop
    execute format('drop policy if exists escrita_exige_atendente_insert on public.%I', t);
    execute format('drop policy if exists escrita_exige_atendente_update on public.%I', t);
    execute format('drop policy if exists escrita_exige_atendente_delete on public.%I', t);
    execute format('create policy escrita_exige_atendente_insert on public.%I as restrictive for insert to authenticated with check (%s)', t, regra);
    execute format('create policy escrita_exige_atendente_update on public.%I as restrictive for update to authenticated using (%s) with check (%s)', t, regra, regra);
    execute format('create policy escrita_exige_atendente_delete on public.%I as restrictive for delete to authenticated using (%s)', t, regra);
  end loop;
end $f$;

do $f$ begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists lgpd_exports_so_admin on storage.objects;
    create policy lgpd_exports_so_admin on storage.objects as restrictive for all to authenticated
      using (case when bucket_id = 'lgpd-exports'
                  then split_part(name, '/', 1) in (
                    select o::text from public.fn_user_org_ids() as o where public.fn_role_at_least(o, 'admin'))
                  else true end)
      with check (case when bucket_id = 'lgpd-exports' then false else true end);
  end if;
end $f$;

notify pgrst, 'reload schema';
