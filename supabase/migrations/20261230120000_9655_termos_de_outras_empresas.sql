-- manifest: **Termos de outras empresas.** Um gatilho recusa (SQLSTATE OE001) a gravação de resposta rápida, modelo, playbook, texto de agente, material, memória, skill e fluxo que cite um nome da lista `organizations.settings.crm.termos_de_outras_empresas`. A lista nasce vazia e, assim, nada muda; só o texto que mudou é conferido.
-- 9655: textos de uma empresa não citam outra (docs/specs/separacao-entre-empresas.md).
--
-- A lista fica em organizations.settings.crm.termos_de_outras_empresas e nasce
-- vazia: sem lista, nada muda. O gatilho fica no banco porque o mesmo texto
-- entra pela tela, pela importação e pelo conector, e a regra precisa valer em
-- todos. `ai_chunks` fica de fora: guarda também conversa de cliente, que pode
-- citar qualquer empresa. Só confere o texto que MUDOU: publicar, arquivar ou
-- reordenar um material antigo não é gravar texto novo.

create or replace function public.fn_texto_comparavel(p_texto text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $f$
  select translate(
    lower(coalesce(p_texto, '')),
    'áàâãäéèêëíìîïóòôõöúùûüçñ',
    'aaaaaeeeeiiiiooooouuuucn'
  );
$f$;

create or replace function public.fn_recusa_texto_de_outra_empresa()
returns trigger
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_termos jsonb;
  v_termo  text;
  v_novo   jsonb := to_jsonb(new);
  v_antigo jsonb;
  v_texto  text := '';
  v_coluna text;
begin
  select o.settings #> '{crm,termos_de_outras_empresas}'
    into v_termos
    from public.organizations o
   where o.id = new.organization_id;
  if v_termos is null or jsonb_typeof(v_termos) <> 'array' then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    v_antigo := to_jsonb(old);
  end if;
  foreach v_coluna in array tg_argv loop
    if tg_op = 'INSERT' or (v_novo -> v_coluna) is distinct from (v_antigo -> v_coluna) then
      v_texto := v_texto || ' ' || coalesce(v_novo ->> v_coluna, '');
    end if;
  end loop;
  if v_texto = '' then
    return new;
  end if;
  v_texto := public.fn_texto_comparavel(v_texto);

  for v_termo in select t from jsonb_array_elements_text(v_termos) as t loop
    if length(trim(v_termo)) >= 3
       and position(public.fn_texto_comparavel(trim(v_termo)) in v_texto) > 0 then
      raise exception 'texto_de_outra_empresa' using errcode = 'OE001', detail = trim(v_termo);
    end if;
  end loop;
  return new;
end
$f$;

revoke all on function public.fn_texto_comparavel(text) from public, anon, authenticated;
revoke all on function public.fn_recusa_texto_de_outra_empresa() from public, anon, authenticated;
grant execute on function public.fn_texto_comparavel(text) to service_role;

do $f$
declare
  v record;
begin
  for v in
    select * from (values
      ('message_templates',       array['title', 'body']),
      ('message_template_groups', array['name']),
      ('campaign_templates',      array['name', 'body']),
      ('proposal_templates',      array['nome', 'descricao', 'sections']),
      ('playbooks_de_venda',      array['conteudo']),
      ('ai_agent_versions',       array['system_prompt']),
      ('ai_knowledge_sources',    array['name', 'source_metadata']),
      ('ai_faq_items',            array['question', 'answer']),
      ('org_memory_versions',     array['content']),
      ('org_memory_entries',      array['title', 'body']),
      ('skill_versions',          array['name', 'description', 'body']),
      ('followup_flow_versions',  array['graph'])
    ) as t(tabela, colunas)
  loop
    execute format('drop trigger if exists trg_texto_de_outra_empresa on public.%I', v.tabela);
    execute format(
      'create trigger trg_texto_de_outra_empresa before insert or update on public.%I for each row execute function public.fn_recusa_texto_de_outra_empresa(%s)',
      v.tabela,
      (select string_agg(quote_literal(c), ', ') from unnest(v.colunas) as c)
    );
  end loop;
end
$f$;

notify pgrst, 'reload schema';
