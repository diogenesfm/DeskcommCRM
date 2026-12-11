-- manifest: **Integração com o Programa de Parceiros (Clínica Elementus).** Duas tabelas só de servidor: `parceiros_whatsapp_pedidos` (cada pedido de envio que o sistema de Parceiros faz pela rota `app/api/v1/integrations/parceiros/whatsapp`, único por organização + `pedido_id`: o mesmo id nunca gera duas mensagens; guarda o pedido fora do horário até a fila enviá-lo) e `parceiros_eventos` (o retrato de cada aviso de etapa enviado ao Parceiros, único por organização + contato + tipo: o mesmo `evento_id` sai sempre com o mesmo corpo, mesmo nas novas tentativas). Leitura só para admin da organização; escrita só pelo `service_role`. Desenho: docs/specs/integracao-parceiros.md.

create table if not exists public.parceiros_whatsapp_pedidos (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  pedido_id        uuid not null,
  telefone         text not null check (telefone ~ '^[0-9]{10,11}$'),
  texto            text not null check (length(btrim(texto)) between 1 and 4096),
  modelo           text check (modelo is null or length(modelo) <= 80),
  parametros       jsonb not null default '[]'::jsonb check (jsonb_typeof(parametros) = 'array'),
  origem           text not null check (origem in (
                     'lembrete_voucher', 'circulo_boas_vindas', 'circulo_amigo_agendou',
                     'circulo_amigo_veio', 'circulo_beneficio_vencendo', 'circulo_novo_nivel',
                     'convite_profissional')),
  status           text not null default 'recebido' check (status in (
                     'recebido', 'na_fila', 'enviado', 'recusado', 'falhou')),
  motivo           text check (motivo is null or length(motivo) <= 200),
  tentativas       integer not null default 0 check (tentativas >= 0),
  contact_id       uuid,
  conversation_id  uuid,
  message_id       uuid,
  enviado_em       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, pedido_id)
);

create index if not exists idx_parceiros_whatsapp_pedidos_fila
  on public.parceiros_whatsapp_pedidos (organization_id, created_at)
  where status = 'na_fila';

create table if not exists public.parceiros_eventos (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  contact_id       uuid not null,
  tipo             text not null check (tipo in ('contato', 'agendou', 'compareceu', 'fechou', 'perdido')),
  corpo            jsonb not null check (jsonb_typeof(corpo) = 'object'),
  origem_evento_id uuid,
  status           text not null default 'pendente' check (status in ('pendente', 'enviado', 'sem_indicacao', 'desistiu')),
  tentativas       integer not null default 0 check (tentativas >= 0),
  ultima_resposta  text check (ultima_resposta is null or length(ultima_resposta) <= 500),
  enviado_em       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- Um aviso de cada tipo por contato: o lead que volta a "agendou" não manda
  -- outro aviso, e o retrato gravado na primeira vez é o que sai sempre.
  unique (organization_id, contact_id, tipo)
);

alter table public.parceiros_whatsapp_pedidos enable row level security;
alter table public.parceiros_eventos enable row level security;

drop policy if exists parceiros_whatsapp_pedidos_select on public.parceiros_whatsapp_pedidos;
create policy parceiros_whatsapp_pedidos_select on public.parceiros_whatsapp_pedidos
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) = 'admin'
  );

drop policy if exists parceiros_eventos_select on public.parceiros_eventos;
create policy parceiros_eventos_select on public.parceiros_eventos
  for select to authenticated using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_user_role_in_org(organization_id) = 'admin'
  );

revoke all on table public.parceiros_whatsapp_pedidos from public, anon, authenticated;
revoke all on table public.parceiros_eventos from public, anon, authenticated;
grant select on table public.parceiros_whatsapp_pedidos to authenticated;
grant select on table public.parceiros_eventos to authenticated;
grant all on table public.parceiros_whatsapp_pedidos to service_role;
grant all on table public.parceiros_eventos to service_role;
