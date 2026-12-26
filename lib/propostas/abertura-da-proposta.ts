/**
 * A ABERTURA DO LINK RASTREADO (migration 9638) — o que acontece quando o
 * cliente abre `/p/prp_…`.
 *
 * Sem sessão: a organização vem SÓ da linha de `crm_proposal_links` achada
 * pelo hash do token, e toda leitura seguinte filtra por ela (service role).
 *
 * Saídas da abertura (sistema vivo, invariantes 1 e 3):
 *   - a linha em `crm_proposal_views` (o contador do dossiê é calculado dela);
 *   - na PRIMEIRA abertura: linha do tempo do negócio e o evento
 *     `proposal.viewed`, que as automações escutam;
 *   - na TERCEIRA em 48 horas: aviso `proposta_visualizada` na Central só para o
 *     dono do negócio (sem dono, para a organização) e linha do tempo.
 *
 * Os efeitos colaterais nunca impedem o cliente de ver a proposta: falha ao
 * registrar vira log, e o PDF sai do mesmo jeito.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaDoAviso, preencher } from "@/lib/i18n/idioma-do-aviso";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { logger } from "@/lib/logger";
import type { GatilhoDeAutomacao } from "@/lib/schemas/webhooks";
import {
  ABERTURAS_PARA_AVISAR,
  JANELA_DA_MESMA_VISITA_MS,
  JANELA_DO_AVISO_MS,
  STATUS_QUE_ABREM,
  decidirAbertura,
  hashDoToken,
} from "./link-rastreado";

/** O tipo no `event_log` e na regra. O `satisfies` amarra o produtor ao catálogo. */
export const EVENTO_PROPOSTA_ABERTA = "proposal.viewed" satisfies GatilhoDeAutomacao;

export const KIND_PROPOSTA_VISUALIZADA = "proposta_visualizada";

export interface PropostaAberta {
  organizationId: string;
  propostaId: string;
  status: string;
  pdfPath: string | null;
  numero: number | null;
  ano: number | null;
}

export type ResultadoDaAbertura =
  | { estado: "nao_encontrada" }
  | { estado: "indisponivel"; proposta: PropostaAberta }
  | { estado: "disponivel"; proposta: PropostaAberta };

interface LinhaDaProposta {
  id: string;
  status: string;
  pdf_path: string | null;
  numero: number | null;
  ano: number | null;
  titulo: string | null;
  lead_id: string | null;
  contact_id: string | null;
}

/**
 * Acha a proposta pelo token e, quando `visitante` vem (não é robô), conta a
 * abertura e dispara os efeitos. `agora` é parâmetro para o teste.
 */
export async function abrirProposta(
  admin: SupabaseClient,
  token: string,
  visitante: string | null,
  agora: Date = new Date(),
): Promise<ResultadoDaAbertura> {
  const { data: link } = await admin
    .from("crm_proposal_links")
    .select("proposal_id, organization_id")
    .eq("token_hash", hashDoToken(token))
    .maybeSingle();
  const vinculo = link as { proposal_id: string; organization_id: string } | null;
  if (!vinculo) return { estado: "nao_encontrada" };

  const organizationId = vinculo.organization_id;
  const { data: linha } = await admin
    .from("crm_proposals")
    .select("id, status, pdf_path, numero, ano, titulo, lead_id, contact_id")
    .eq("organization_id", organizationId)
    .eq("id", vinculo.proposal_id)
    .maybeSingle();
  const p = linha as LinhaDaProposta | null;
  if (!p) return { estado: "nao_encontrada" };

  const proposta: PropostaAberta = {
    organizationId,
    propostaId: p.id,
    status: p.status,
    pdfPath: p.pdf_path,
    numero: p.numero,
    ano: p.ano,
  };
  if (!(STATUS_QUE_ABREM as readonly string[]).includes(p.status) || !p.pdf_path) {
    return { estado: "indisponivel", proposta };
  }

  if (visitante) {
    try {
      await contarAbertura(admin, organizationId, p, visitante, agora);
    } catch (e) {
      logger.error("[proposta.abertura] falha ao registrar a abertura", {
        error: e instanceof Error ? e.message : String(e),
        proposal_id: p.id,
      });
    }
  }
  return { estado: "disponivel", proposta };
}

async function contarAbertura(
  admin: SupabaseClient,
  organizationId: string,
  p: LinhaDaProposta,
  visitante: string,
  agora: Date,
): Promise<void> {
  const desde = (ms: number) => new Date(agora.getTime() - ms).toISOString();

  const { data: repetida } = await admin
    .from("crm_proposal_views")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("proposal_id", p.id)
    .eq("visitante", visitante)
    .gte("viewed_at", desde(JANELA_DA_MESMA_VISITA_MS))
    .limit(1)
    .maybeSingle();
  if (repetida) return;

  const { error: erroDaAbertura } = await admin.from("crm_proposal_views").insert({
    organization_id: organizationId,
    proposal_id: p.id,
    viewed_at: agora.toISOString(),
    visitante,
  });
  if (erroDaAbertura) throw new Error(erroDaAbertura.message);

  const { count: total } = await admin
    .from("crm_proposal_views")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("proposal_id", p.id);
  const { count: recentes } = await admin
    .from("crm_proposal_views")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("proposal_id", p.id)
    .gte("viewed_at", desde(JANELA_DO_AVISO_MS));

  let avisoAberto = false;
  if ((recentes ?? 0) === ABERTURAS_PARA_AVISAR) {
    const { data: aviso } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", KIND_PROPOSTA_VISUALIZADA)
      .eq("ref_id", p.id)
      .eq("status", "open")
      .limit(1)
      .maybeSingle();
    avisoAberto = Boolean(aviso);
  }

  const decisao = decidirAbertura({
    contou: true,
    total: total ?? 1,
    recentes: recentes ?? 1,
    avisoAberto,
  });
  const numero = p.numero && p.ano ? `${String(p.numero).padStart(4, "0")}/${p.ano}` : null;

  if (decisao.registrarPrimeira) {
    if (p.lead_id) {
      await emitLeadActivity(admin, {
        organizationId, leadId: p.lead_id, contactId: p.contact_id,
        type: "proposal_viewed", sourceModule: "proposals", sourceId: p.id,
        actor: { type: "api_token", id: "link:proposta-aberta" },
        reason: numero
          ? `O cliente abriu a proposta ${numero} pela primeira vez`
          : "O cliente abriu a proposta pela primeira vez",
        payload: { proposal_id: p.id, aberturas: 1 },
      });
    }
    const { error } = await admin.from("event_log").insert({
      organization_id: organizationId,
      event_type: "proposal.viewed",
      entity_kind: "crm_lead",
      entity_id: p.lead_id,
      payload: { proposal_id: p.id, lead_id: p.lead_id, contact_id: p.contact_id, aberturas: 1 },
    });
    if (error) {
      logger.warn("[proposta.abertura] abertura contada, mas o evento não foi publicado", {
        error: error.message, proposal_id: p.id,
      });
    }
  }

  if (decisao.avisarDono) {
    await avisarDono(admin, organizationId, p, numero);
  }
}

async function avisarDono(
  admin: SupabaseClient,
  organizationId: string,
  p: LinhaDaProposta,
  numero: string | null,
): Promise<void> {
  let dono: string | null = null;
  if (p.lead_id) {
    const { data: lead } = await admin
      .from("crm_leads")
      .select("owner_user_id")
      .eq("organization_id", organizationId)
      .eq("id", p.lead_id)
      .maybeSingle();
    dono = (lead as { owner_user_id: string | null } | null)?.owner_user_id ?? null;
  }
  let cliente: string | null = null;
  if (p.contact_id) {
    const { data: contato } = await admin
      .from("contacts")
      .select("name, display_name")
      .eq("organization_id", organizationId)
      .eq("id", p.contact_id)
      .maybeSingle();
    cliente = nomeDoContato(contato as { name: string | null; display_name: string | null } | null);
  }
  const idioma = await idiomaDoAviso(admin, organizationId);
  const rotulo = numero ?? ((p.titulo ?? "").trim().slice(0, 80) || traduzir("sem título", idioma));
  const title = cliente
    ? preencher(traduzir("{cliente} abriu a proposta {proposta} 3 vezes em 48 horas", idioma), { cliente, proposta: rotulo })
    : preencher(traduzir("O cliente abriu a proposta {proposta} 3 vezes em 48 horas", idioma), { proposta: rotulo });

  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: organizationId,
    kind: KIND_PROPOSTA_VISUALIZADA,
    severity: "info",
    title,
    body: traduzir("O interesse está quente: ligue hoje e tire as dúvidas antes que a proposta esfrie.", idioma),
    ref_kind: "proposal",
    ref_id: p.id,
    status: "open",
    para_user_id: dono,
  });
  if (error) {
    logger.error("[proposta.abertura] falha ao abrir o aviso na Central", { error: error.message, proposal_id: p.id });
  }

  if (p.lead_id) {
    await emitLeadActivity(admin, {
      organizationId, leadId: p.lead_id, contactId: p.contact_id,
      type: "proposal_viewed", sourceModule: "proposals", sourceId: p.id,
      actor: { type: "api_token", id: "link:proposta-aberta" },
      reason: `O cliente abriu a proposta ${ABERTURAS_PARA_AVISAR} vezes em 48 horas`,
      payload: { proposal_id: p.id, aberturas_em_48h: ABERTURAS_PARA_AVISAR },
    });
  }
}
