-- manifest: **Conversas diárias (docs/specs/conversas-diarias.md).** `conversas_diarias` guarda uma linha de números por organização e dia; `contatos_conhecidos` guarda só o hash dos telefones que já eram da base antes do CRM. `fn_conversas_do_dia_base` classifica cada conversa do dia (grupo, equipe, lead novo, resposta ao nosso contato, já conhecido, troca de número) e `fn_conversas_do_dia` soma; as duas só para `service_role`. Nenhum nome, telefone ou texto é guardado. Desligado por padrão (`organizations.settings.conversas_diarias.ligada`). Reaplicável.

create table if not exists public.conversas_diarias (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations(id) on delete cascade,
  dia                    date not null,
  total                  integer not null check (total >= 0),
  -- [{id, nome, papel, total}]: uma entrada por número da empresa.
  por_caixa              jsonb not null default '[]'::jsonb,
  pessoas                integer check (pessoas >= 0),
  novos_no_dia           integer check (novos_no_dia >= 0),
  responderam_contato    integer check (responderam_contato >= 0),
  ja_conhecidos          integer check (ja_conhecidos >= 0),
  trocas_de_numero       integer check (trocas_de_numero >= 0),
  -- [{de, para, total}], com o nome dos números da empresa.
  trocas_de_para         jsonb not null default '[]'::jsonb,
  so_mensagens_nossas    integer check (so_mensagens_nossas >= 0),
  aguardando_atendimento integer check (aguardando_atendimento >= 0),
  -- Nulo = não medido (dia passado, ou nenhuma etapa escolhida). Nunca zero por falta de dado.
  em_followup            integer check (em_followup >= 0),
  fechados               integer check (fechados >= 0),
  por_status             jsonb,
  por_etapa              jsonb,
  grupos_excluidos       integer check (grupos_excluidos >= 0),
  equipe_excluida        integer check (equipe_excluida >= 0),
  instagram_manual       integer check (instagram_manual between 0 and 100000),
  observacao             text check (length(observacao) <= 1000),
  calculado_em           timestamptz not null default now(),
  parcial                boolean not null default true,
  -- 'CRM' = calculado aqui; outro texto = importado.
  fonte                  text not null default 'CRM' check (length(btrim(fonte)) between 1 and 80),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint conversas_diarias_org_dia_key unique (organization_id, dia)
);

comment on table public.conversas_diarias is
  'Conversas por dia de cada organização, só números (docs/specs/conversas-diarias.md). Escrita só pelo servidor; leitura de gerente para cima.';

alter table public.conversas_diarias enable row level security;
revoke all on table public.conversas_diarias from public, anon, authenticated;
grant select on table public.conversas_diarias to authenticated;
grant select, insert, update, delete on table public.conversas_diarias to service_role;

drop policy if exists tenant_isolation_conversas_diarias_select on public.conversas_diarias;
create policy tenant_isolation_conversas_diarias_select on public.conversas_diarias
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'manager')
  );

create table if not exists public.contatos_conhecidos (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- sha256 de organização + telefone: não serve para listar números.
  chave_hash      bytea not null check (octet_length(chave_hash) = 32),
  origem          text not null default 'importado' check (length(btrim(origem)) between 1 and 80),
  created_at      timestamptz not null default now(),
  primary key (organization_id, chave_hash)
);

comment on table public.contatos_conhecidos is
  'Telefones que já eram da base da empresa antes do CRM, só o hash por organização: quem está aqui não conta como lead novo.';

alter table public.contatos_conhecidos enable row level security;
revoke all on table public.contatos_conhecidos from public, anon, authenticated;
grant select, insert, delete on table public.contatos_conhecidos to service_role;

drop policy if exists tenant_isolation_contatos_conhecidos_all on public.contatos_conhecidos;
create policy tenant_isolation_contatos_conhecidos_all on public.contatos_conhecidos
  for all to authenticated
  using (organization_id in (select public.fn_user_org_ids()) and public.fn_role_at_least(organization_id, 'admin'))
  with check (organization_id in (select public.fn_user_org_ids()) and public.fn_role_at_least(organization_id, 'admin'));

-- O telefone sem o nono dígito do Brasil: o WhatsApp entrega o mesmo celular das duas formas.
create or replace function public.fn_chave_do_telefone(p_telefone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when d = '' then null
           when length(d) = 13 and left(d, 2) = '55' and substr(d, 5, 1) = '9' then left(d, 4) || substr(d, 6)
           else d
         end
    from (select regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g') as d) x;
$$;
revoke execute on function public.fn_chave_do_telefone(text) from public, anon, authenticated;
grant execute on function public.fn_chave_do_telefone(text) to service_role;

create or replace function public.fn_hash_do_telefone(p_org uuid, p_telefone text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.sha256(pg_catalog.convert_to(p_org::text || ':' || public.fn_chave_do_telefone(p_telefone), 'UTF8'));
$$;
revoke execute on function public.fn_hash_do_telefone(uuid, text) from public, anon, authenticated;
grant execute on function public.fn_hash_do_telefone(uuid, text) to service_role;

-- Uma linha por conversa com mensagem no intervalo. É a régua única: a soma do
-- dia e a lista da tela leem daqui.
create or replace function public.fn_conversas_do_dia_base(
  p_org uuid,
  p_inicio timestamptz,
  p_fim timestamptz
)
returns table (
  conversation_id uuid,
  contact_id uuid,
  pessoa text,
  caixa text,
  exclusao text,
  do_cliente boolean,
  respondida boolean,
  -- 'novo' | 'respondeu_contato' | 'ja_conhecido' | null
  chegada text,
  troca_de text,
  troca_em timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  with canais as (
    -- Número reconectado ganha outra linha em channel_sessions: a caixa é o número.
    select cs.id, coalesce(public.fn_chave_do_telefone(cs.phone_number), cs.id::text) as caixa,
           public.fn_chave_do_telefone(cs.phone_number) as fone
      from public.channel_sessions cs
     where cs.organization_id = p_org
  ),
  internos as (
    select public.fn_chave_do_telefone(e.telefone) as fone
      from public.equipe_avisos e
     where e.organization_id = p_org and e.ativo and e.arquivado_em is null
    union
    select public.fn_chave_do_telefone(u.whatsapp_e164)
      from public.user_organizations u
     where u.organization_id = p_org and u.revoked_at is null and u.whatsapp_e164 is not null
    union
    select c.fone from canais c where c.fone is not null
  ),
  do_dia as (
    select m.conversation_id,
           bool_or(m.direction = 'inbound') as do_cliente,
           -- Resposta vem depois da fala do cliente: o que mandamos antes não o atendeu.
           coalesce(max(m.sent_at) filter (where m.direction = 'outbound' and m.sent_via not in ('automation', 'system'))
             >= min(m.sent_at) filter (where m.direction = 'inbound'), false) as respondida,
           min(m.sent_at) filter (where m.direction = 'inbound') as primeira_do_cliente
      from public.messages m
     where m.organization_id = p_org
       and m.sent_at >= p_inicio and m.sent_at < p_fim
       and m.type not in ('reaction', 'system')
       and (m.direction = 'inbound' or m.status <> 'failed')
     group by m.conversation_id
  ),
  conversas as (
    select d.*, v.contact_id, v.is_group, ca.caixa, ct.contact_type,
           public.fn_chave_do_telefone(ct.phone_number) as fone,
           coalesce(public.fn_chave_do_telefone(ct.phone_number), coalesce(ct.is_merged_into, ct.id)::text) as pessoa
      from do_dia d
      join public.conversations v on v.id = d.conversation_id and v.organization_id = p_org
      join public.contacts ct on ct.id = v.contact_id and ct.organization_id = p_org
      join canais ca on ca.id = v.channel_session_id
  ),
  classificadas as (
    select c.*,
           case when c.is_group then 'grupo'
                when c.contact_type = 'equipe' or c.fone in (select i.fone from internos i) then 'equipe'
           end as exclusao
      from conversas c
  ),
  -- Todos os contatos da mesma pessoa (com e sem o nono dígito, e os fundidos).
  irmaos as (
    select distinct p.pessoa, ct.id as contact_id
      from (select distinct k.pessoa from classificadas k where k.exclusao is null) p
      join public.contacts ct
        on ct.organization_id = p_org
       and coalesce(public.fn_chave_do_telefone(ct.phone_number), coalesce(ct.is_merged_into, ct.id)::text) = p.pessoa
  ),
  antes as (
    select i.pessoa,
           bool_or(m.direction = 'inbound') as escreveu_antes,
           bool_or(m.direction = 'outbound') as escrevemos_antes
      from irmaos i
      join public.conversations v on v.contact_id = i.contact_id and v.organization_id = p_org and not v.is_group
      join public.messages m on m.conversation_id = v.id
     where m.sent_at < p_inicio
       and m.type not in ('reaction', 'system')
       and (m.direction = 'inbound' or m.status <> 'failed')
     group by i.pessoa
  ),
  -- A primeira fala da pessoa no dia, em qualquer número, e se nós falamos antes dela.
  chegada as (
    select k.pessoa,
           (array_agg(k.conversation_id order by k.primeira_do_cliente, k.conversation_id))[1] as conversation_id,
           min(k.primeira_do_cliente) as em
      from classificadas k
     where k.exclusao is null and k.do_cliente and k.contact_type = 'cliente'
     group by k.pessoa
  ),
  chegadas as (
    select g.conversation_id,
           case
             when exists (select 1 from public.contatos_conhecidos n
                           where n.organization_id = p_org
                             and n.chave_hash = public.fn_hash_do_telefone(p_org, g.pessoa)) then 'ja_conhecido'
             when coalesce(a.escrevemos_antes, false)
               or exists (select 1 from irmaos i
                            join public.conversations v on v.contact_id = i.contact_id and v.organization_id = p_org and not v.is_group
                            join public.messages m on m.conversation_id = v.id
                           where i.pessoa = g.pessoa and m.direction = 'outbound' and m.status <> 'failed'
                             and m.sent_via not in ('automation', 'system')
                             and m.type not in ('reaction', 'system')
                             and m.sent_at >= p_inicio and m.sent_at < g.em) then 'respondeu_contato'
             else 'novo'
           end as chegada
      from chegada g
      left join antes a on a.pessoa = g.pessoa
     where not coalesce(a.escreveu_antes, false)
  ),
  -- As falas do cliente no dia e a última antes dele, com o número por onde vieram.
  falas as (
    select i.pessoa, m.conversation_id, m.sent_at, m.id, ca.caixa
      from irmaos i
      join public.conversations v on v.contact_id = i.contact_id and v.organization_id = p_org and not v.is_group
      join public.messages m on m.conversation_id = v.id
      join canais ca on ca.id = m.channel_session_id
     where m.direction = 'inbound' and m.type not in ('reaction', 'system')
       and m.sent_at < p_fim
       and i.pessoa in (select k.pessoa from classificadas k where k.exclusao is null and k.do_cliente)
  ),
  saltos as (
    select f.*, lag(f.caixa) over (partition by f.pessoa order by f.sent_at, f.id) as anterior
      from falas f
  ),
  trocas as (
    select distinct on (s.conversation_id) s.conversation_id, s.anterior, s.sent_at
      from saltos s
     where s.anterior is not null and s.anterior <> s.caixa and s.sent_at >= p_inicio
     order by s.conversation_id, s.sent_at
  )
  select k.conversation_id, k.contact_id, k.pessoa, k.caixa, k.exclusao, k.do_cliente, k.respondida,
         h.chegada, tr.anterior, tr.sent_at
    from classificadas k
    left join chegadas h on h.conversation_id = k.conversation_id and k.exclusao is null
    left join trocas tr on tr.conversation_id = k.conversation_id and k.exclusao is null;
$$;

revoke execute on function public.fn_conversas_do_dia_base(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_conversas_do_dia_base(uuid, timestamptz, timestamptz) to service_role;

-- Os números da empresa, um por caixa, com o nome da conexão mais recente.
create or replace function public.fn_caixas_da_organizacao(p_org uuid)
returns table (caixa text, id uuid, nome text, ids uuid[])
language sql
stable
security invoker
set search_path = ''
as $$
  select x.caixa,
         (array_agg(x.id order by (x.archived_at is null) desc, x.created_at desc))[1],
         coalesce((array_agg(x.nome order by (x.archived_at is null) desc, x.created_at desc) filter (where x.nome is not null))[1], 'Sem nome'),
         array_agg(x.id)
    from (select cs.id, cs.archived_at, cs.created_at, nullif(btrim(cs.display_name), '') as nome,
                 coalesce(public.fn_chave_do_telefone(cs.phone_number), cs.id::text) as caixa
            from public.channel_sessions cs
           where cs.organization_id = p_org) x
   group by x.caixa;
$$;
revoke execute on function public.fn_caixas_da_organizacao(uuid) from public, anon, authenticated;
grant execute on function public.fn_caixas_da_organizacao(uuid) to service_role;

-- A soma do dia. `p_estado_atual`: o dia ainda é hoje (ou acabou de fechar), então
-- status, etapa e follow-up de agora valem para ele; nos outros dias saem nulos.
create or replace function public.fn_conversas_do_dia(
  p_org uuid,
  p_inicio timestamptz,
  p_fim timestamptz,
  p_estado_atual boolean,
  p_etapas_followup uuid[] default '{}',
  p_etapas_fechado uuid[] default '{}'
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with b as materialized (
    select * from public.fn_conversas_do_dia_base(p_org, p_inicio, p_fim)
  ),
  v as (select * from b where b.exclusao is null),
  cx as (select * from public.fn_caixas_da_organizacao(p_org)),
  leads as (
    select distinct l.id, l.stage_id
      from v
      join public.crm_leads l on l.organization_id = p_org and l.contact_id = v.contact_id and l.status = 'open'
     where p_estado_atual
  )
  select jsonb_build_object(
    'total', (select count(*) from v),
    'pessoas', (select count(distinct v.pessoa) from v),
    'por_caixa', (select coalesce(jsonb_agg(jsonb_build_object('id', cx.id, 'nome', cx.nome, 'total', n.total) order by n.total desc, cx.nome), '[]'::jsonb)
                    from (select v.caixa, count(*) as total from v group by v.caixa) n join cx on cx.caixa = n.caixa),
    'novos_no_dia', (select count(*) from v where v.chegada = 'novo'),
    'responderam_contato', (select count(*) from v where v.chegada = 'respondeu_contato'),
    'ja_conhecidos', (select count(*) from v where v.chegada = 'ja_conhecido'),
    'trocas_de_numero', (select count(*) from v where v.troca_de is not null),
    'trocas_de_para', (select coalesce(jsonb_agg(jsonb_build_object('de', x.de, 'para', x.para, 'total', x.total) order by x.total desc, x.de, x.para), '[]'::jsonb)
                         from (select a.nome as de, c.nome as para, count(*) as total
                                 from v join cx a on a.caixa = v.troca_de join cx c on c.caixa = v.caixa
                                group by a.nome, c.nome) x),
    'so_mensagens_nossas', (select count(*) from v where not v.do_cliente),
    'aguardando_atendimento', (select count(*) from v where v.do_cliente and not v.respondida),
    'em_followup', case when p_estado_atual and cardinality(p_etapas_followup) > 0
                        then (select count(distinct v.conversation_id) from v
                                join public.crm_leads l on l.organization_id = p_org and l.contact_id = v.contact_id
                                 and l.status = 'open' and l.stage_id = any (p_etapas_followup)) end,
    'fechados', (select count(*) from public.crm_leads l
                  where l.organization_id = p_org and l.status = 'won'
                    and l.closed_at >= p_inicio and l.closed_at < p_fim
                    and (cardinality(p_etapas_fechado) = 0 or l.stage_id = any (p_etapas_fechado))),
    'por_status', case when p_estado_atual then
                    (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb)
                       from (select c.status, count(*) as n from v join public.conversations c on c.id = v.conversation_id group by c.status) s) end,
    'por_etapa', case when p_estado_atual then
                    (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.name, 'total', e.n) order by e.position), '[]'::jsonb)
                       from (select st.id, st.name, st.position, count(*) as n
                               from leads join public.crm_stages st on st.id = leads.stage_id and st.organization_id = p_org
                              group by st.id, st.name, st.position) e) end,
    'grupos_excluidos', (select count(*) from b where b.exclusao = 'grupo'),
    'equipe_excluida', (select count(*) from b where b.exclusao = 'equipe')
  );
$$;

revoke execute on function public.fn_conversas_do_dia(uuid, timestamptz, timestamptz, boolean, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.fn_conversas_do_dia(uuid, timestamptz, timestamptz, boolean, uuid[], uuid[]) to service_role;

-- Os telefones chegam por aqui e só o hash fica. Devolve quantos entraram.
create or replace function public.fn_registrar_contatos_conhecidos(p_org uuid, p_telefones text[], p_origem text)
returns integer
language sql
volatile
security invoker
set search_path = ''
as $$
  with novos as (
    insert into public.contatos_conhecidos (organization_id, chave_hash, origem)
    select distinct p_org, public.fn_hash_do_telefone(p_org, t), p_origem
      from unnest(p_telefones) t
     where length(public.fn_chave_do_telefone(t)) between 10 and 15
    on conflict do nothing
    returning 1
  )
  select count(*)::integer from novos;
$$;
revoke execute on function public.fn_registrar_contatos_conhecidos(uuid, text[], text) from public, anon, authenticated;
grant execute on function public.fn_registrar_contatos_conhecidos(uuid, text[], text) to service_role;

-- A trava do código de verificação (9644) alcança as tabelas novas.
do $f$ begin perform public.fn_aplicar_trava_de_mfa(); end $f$;

notify pgrst, 'reload schema';
