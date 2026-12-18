-- manifest: **A proposta enviada ganha um link rastreado: cada abertura fica registrada e o dono do negócio é avisado quando o cliente volta a ela.** O envio pelo WhatsApp continua mandando o PDF, agora com a legenda trazendo um link curto (`/p/prp_…`). Quem abre o link recebe o mesmo PDF; o servidor grava a abertura em `crm_proposal_views` (sem IP: só um resumo SHA-256 do visitante, para não contar duas vezes a mesma pessoa em 30 minutos) e, na terceira abertura em 48 horas, abre o aviso `proposta_visualizada` na Central para o dono do negócio (`para_user_id`), além de publicar `proposal.viewed` para as automações. O token fica só como hash em `crm_proposal_links`, que só o servidor escreve (a sessão só lê, pela organização). Kind novo no bloco ÚNICO do `agent_inbox_items_kind_check`, antes de `other`, espelhado no baseline. Aditiva e idempotente.
-- 9638: link rastreado da proposta comercial.
--
-- Duas tabelas, e não colunas em `crm_proposals`, de propósito:
--   * a sessão (`authenticated`) pode dar UPDATE em `crm_proposals` em rascunho e
--     enviada, e o gatilho de transição só protege os campos do envio. Um
--     contador ou o hash do token ali seriam graváveis por qualquer agente da
--     organização. Aqui a sessão só LÊ;
--   * o número de aberturas é CALCULADO das linhas de `crm_proposal_views`
--     (doutrina DIRC): nada a sincronizar.

create table if not exists public.crm_proposal_links (
  proposal_id      uuid primary key references public.crm_proposals(id) on delete cascade,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  token_hash       text not null,
  created_at       timestamptz not null default now()
);
create unique index if not exists uniq_crm_proposal_links_token_hash
  on public.crm_proposal_links (token_hash);
create index if not exists idx_crm_proposal_links_org
  on public.crm_proposal_links (organization_id);

alter table public.crm_proposal_links enable row level security;

drop policy if exists tenant_isolation_crm_proposal_links_select on public.crm_proposal_links;
create policy tenant_isolation_crm_proposal_links_select on public.crm_proposal_links
  for select to authenticated using (organization_id in (select public.fn_user_org_ids()));

revoke all on table public.crm_proposal_links from public, anon, authenticated;
grant select on table public.crm_proposal_links to authenticated;
grant all on table public.crm_proposal_links to service_role;

comment on table public.crm_proposal_links is
  'O link rastreado de uma proposta enviada: só o SHA-256 do token (o link curto /p/prp_… mostrado ao cliente nunca é guardado). Uma linha por proposta; o reenvio troca o hash. Escrita só pelo servidor (rota de envio).';

create table if not exists public.crm_proposal_views (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  proposal_id      uuid not null references public.crm_proposals(id) on delete cascade,
  viewed_at        timestamptz not null default now(),
  visitante        text not null
);
create index if not exists idx_crm_proposal_views_proposta
  on public.crm_proposal_views (proposal_id, viewed_at desc);
create index if not exists idx_crm_proposal_views_org
  on public.crm_proposal_views (organization_id, viewed_at desc);

alter table public.crm_proposal_views enable row level security;

drop policy if exists tenant_isolation_crm_proposal_views_select on public.crm_proposal_views;
create policy tenant_isolation_crm_proposal_views_select on public.crm_proposal_views
  for select to authenticated using (organization_id in (select public.fn_user_org_ids()));

revoke all on table public.crm_proposal_views from public, anon, authenticated;
grant select on table public.crm_proposal_views to authenticated;
grant all on table public.crm_proposal_views to service_role;

comment on table public.crm_proposal_views is
  'Cada abertura contada do link rastreado da proposta. `visitante` é um resumo SHA-256 (IP + navegador + segredo da instalação), nunca o IP: serve só para não contar duas vezes a mesma pessoa em 30 minutos. Robôs de pré-visualização (WhatsApp, Facebook, Telegram) não entram.';

-- Vocabulário COMPLETO (igual ao bloco único do baseline, cerca
-- `kind-check-migration-x-baseline`): o kind novo entra antes de 'other'. Em
-- bloco DO para o drop e o add andarem juntos.
do $$
begin
  alter table public.agent_inbox_items
    drop constraint if exists agent_inbox_items_kind_check;
  alter table public.agent_inbox_items
    add constraint agent_inbox_items_kind_check check (kind in (
    'appointment_outcome_required',
    'appointment_recovery_review',
    'qr_rescan',
    'routing_unassigned',
    'job_dead',
    'event_dead',
    'budget_exceeded',
    'handoff',
    'promotion_review',
    'judge_unaligned',
    'followup_dead',
    'snooze_expired',
    'next_action_ambiguous',
    'risk_backlog_seeded',
    'reactivation_expired',
    'capabilities_missing',
    'message_send_stuck',
    'midia_nao_lida',
    'channel_template_review',
    'channel_number_alert',
    'promise_unfulfilled',
    'contact_proposal_expired',
    'budget_warning',
    'conhecimento_nao_indexado',
    'voice_call_missed',
    'case_stale',
    'aviso_de_caso_nao_entregue',
    'followup_sem_agente',
    'canal_mudo_sem_numero',
    'proposal_expired_notice',
    'proposal_acceptance_rate_drop',
    'proposal_promised_not_created',
    'proposta_travada',
    'proposta_pronta_para_revisao',
    'org_reativada',
    'jev_pedido_de_humano',
    'jev_parar_de_receber',
    'canal_pausado',
    'cobranca',
    'email_de_login_trocado',
    'task_due',
    'task_overdue',
    'recuperacao_da_queda',
    'cliente_sem_resposta_na_queda',
    'assinatura_desconectada',
    'channel_template_review_direct',
    'routing_ia_wait_expired',
    'followup_descartado',
    'proposta_visualizada',
    'other'
  ));
end;
$$;

notify pgrst, 'reload schema';
