-- manifest: **A anonimização alcança a venda gravada com outra grafia do telefone.** `fn_renovacoes_contato_anonimizado` (9653) comparava o telefone exato; a venda ainda sem contato ligado, com ou sem o nono dígito, ou com um telefone extra da ficha, ficava com nome e número. Agora compara por `fn_telefone_variantes` o principal e os extras de `contact_phones`. Assinatura, gatilho e grants inalterados. Prova em `tests/invariants/renovacoes.test.ts`.
create or replace function public.fn_renovacoes_contato_anonimizado()
  returns trigger
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  -- Principal e extras, com e sem o nono dígito: a importação liga pelas mesmas grafias.
  v_telefones text[] := array(
    select distinct v
      from (select old.phone_number as numero
            union all
            select phone_number from public.contact_phones
             where organization_id = new.organization_id and contact_id = new.id) t,
           unnest(public.fn_telefone_variantes(t.numero)) v);
begin
  update public.renovacoes
     set nome = '[redigido]', telefone = null, email = null, equipamento = null, observacao = null,
         situacao = case when situacao in ('ativa', 'avisada') then 'nao_renovou' else situacao end,
         -- A chave é um resumo do nome e do telefone: troca-se também.
         chave_importacao = 'redigida-' || id::text,
         updated_at = now()
   where organization_id = new.organization_id
     and (contact_id = new.id
          or (contact_id is null and regexp_replace(telefone, '\D', '', 'g') = any (v_telefones))
          or (contact_id is null and lower(email) = lower(old.email)));
  return new;
end$$;
revoke all on function public.fn_renovacoes_contato_anonimizado() from public, anon, authenticated;

notify pgrst, 'reload schema';
