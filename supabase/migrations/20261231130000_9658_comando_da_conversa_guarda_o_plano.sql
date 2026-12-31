-- manifest: **Os contadores da caixa de entrada deixam de refazer o comando a cada conversa.** `comando_da_conversa` era `language sql` com `security definer`, forma que o Postgres não embute: a preparação da função se repetia por linha e respondia por quase todo o tempo das abas Fila e Automático. Passa a `plpgsql`, que guarda o plano, com `cost 1000` para os filtros baratos virem antes. Medido em produção (só leitura, 1.128 conversas sem dono): 51–58 ms → 8 ms na aba Automático e 13–20 ms → 4–5 ms na Fila; resultado idêntico nas 2.017 conversas. Regra, assinatura, parâmetro SEM NOME, `security definer` e grants inalterados. Prova em `tests/invariants/o-comando-da-conversa-le-o-bit-do-contato.test.ts`.
create or replace function public.comando_da_conversa(public.conversations)
returns text
language plpgsql
stable
security definer
set search_path = public
cost 1000
as $comando$
declare
  v_comando text;
begin
  -- Dono, fim e trava decidem ANTES (`fn_comando_da_conversa`) e não passam
  -- pelas perguntas abaixo: elas só alcançam o `automatico`, o único comando
  -- que promete alguém respondendo.
  v_comando := public.fn_comando_da_conversa(
    $1.status,
    $1.assigned_to_user_id,
    $1.bot_silenced_until,
    -- O bit da LINHA (contato_trava_humano), não subconsulta a contacts:
    -- a migration 0645 moveu a trava para a conversa justamente para
    -- acabar com duas consultas por linha (issue #2739).
    $1.contato_trava_humano,
    false,
    now(),
    coalesce($1.is_group, false)
  );
  if v_comando <> 'automatico' then
    return v_comando;
  end if;
  if not public.fn_org_tem_automatico($1.organization_id) then
    return 'ninguem';
  end if;
  if not public.fn_automatico_da_conversa(
       $1.organization_id,
       $1.channel_session_id,
       $1.contact_id
     ) then
    return 'aguardando';
  end if;
  return 'automatico';
end;
$comando$;

revoke execute on function public.comando_da_conversa(public.conversations) from public, anon;
grant  execute on function public.comando_da_conversa(public.conversations) to authenticated, service_role;

notify pgrst, 'reload schema';
