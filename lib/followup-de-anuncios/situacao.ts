/**
 * Grava a situação do contato (`situacoes_dos_contatos`, migration 9520) e,
 * quando a organização ligou `mover_no_funil`, leva o efeito ao negócio aberto
 * do contato pelos caminhos que o CRM já tem (docs/specs/followup-de-anuncios.md,
 * seção 2):
 *  - Agendou → etapa `agendado`, o mesmo caminho da agenda;
 *  - Fechou → valor do negócio e ganho, por `encerraDemanda`;
 *  - Não fechou → perda com o motivo escolhido, por `encerraDemanda`.
 * É por esses caminhos que as regras de Configurações › Conversões mandam
 * Agendamento e Compra ao Google Ads e à Meta, sem código novo de envio.
 *
 * ⚠️ FILTRA `organization_id` EM TODA CONSULTA: os chamadores usam o client
 * service-role (rota depois de `requireRole`, consumidor do `event_log`).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "@/lib/api/handlers/types";
import { encerraDemanda } from "@/lib/leads/encerramento";
import { moverLeadParaEtapaDeAgendamento } from "@/lib/leads/appointment-stage-move";
import { logger } from "@/lib/logger";
import { leituraPodeAvancar, type Situacao } from "./vocabulario";

export interface SituacaoGravada {
  situacao: Situacao;
  orcamento_cents: number | null;
  orcamento_texto: string | null;
  venda_cents: number | null;
  consulta_em: string | null;
  agendou_em: string | null;
  fechou_em: string | null;
  marcado_por: "leitura" | "pessoa";
  updated_at: string;
}

export const COLUNAS_DA_SITUACAO =
  "contact_id, situacao, orcamento_cents, orcamento_texto, venda_cents, consulta_em, agendou_em, fechou_em, marcado_por, updated_at";

export interface EntradaDaSituacao {
  organizationId: string;
  contactId: string;
  situacao: Situacao;
  origem: "leitura" | "pessoa";
  userId?: string | null;
  messageId?: string | null;
  valorCents?: number | null;
  valorTexto?: string | null;
  consultaEm?: Date | null;
  /** Só em "Não fechou": o motivo da perda do negócio (vocabulário canônico). */
  motivoDaPerda?: string | null;
  requestId: string;
  /** Quando ligado, o efeito vai ao negócio aberto do contato. */
  moverNoFunil: boolean;
  agora?: Date;
}

export type ResultadoDaSituacao =
  | { gravou: true; funil: string | null }
  | { gravou: false; motivo: "marcado_por_pessoa" | "nao_avanca" | "falha_de_escrita" };

export async function gravarSituacao(admin: SupabaseClient, e: EntradaDaSituacao): Promise<ResultadoDaSituacao> {
  const agora = (e.agora ?? new Date()).toISOString();
  const { data: atual, error: erroLeitura } = await admin
    .from("situacoes_dos_contatos")
    .select("situacao, marcado_por, orcamento_cents, orcamento_texto")
    .eq("organization_id", e.organizationId)
    .eq("contact_id", e.contactId)
    .maybeSingle<{ situacao: Situacao; marcado_por: string; orcamento_cents: number | null; orcamento_texto: string | null }>();
  if (erroLeitura) return { gravou: false, motivo: "falha_de_escrita" };

  if (e.origem === "leitura" && atual) {
    if (atual.marcado_por === "pessoa") return { gravou: false, motivo: "marcado_por_pessoa" };
    if (!leituraPodeAvancar(atual.situacao, e.situacao)) return { gravou: false, motivo: "nao_avanca" };
  }

  const linha: Record<string, unknown> = {
    organization_id: e.organizationId,
    contact_id: e.contactId,
    situacao: e.situacao,
    marcado_por: e.origem,
    marcado_por_user_id: e.origem === "pessoa" ? (e.userId ?? null) : null,
    message_id: e.messageId ?? null,
    updated_at: agora,
  };
  if (e.situacao === "orcamento_enviado") {
    linha.orcamento_cents = e.valorCents ?? atual?.orcamento_cents ?? null;
    linha.orcamento_texto = e.valorTexto ?? atual?.orcamento_texto ?? null;
  }
  if (e.situacao === "agendou") {
    linha.agendou_em = agora;
    linha.consulta_em = e.consultaEm ? e.consultaEm.toISOString() : null;
  }
  if (e.situacao === "fechou") {
    linha.fechou_em = agora;
    linha.venda_cents = e.valorCents ?? null;
  }

  const { error } = await admin.from("situacoes_dos_contatos").upsert(linha, { onConflict: "organization_id,contact_id" });
  if (error) {
    logger.warn("[followup] situação não gravada", { organization_id: e.organizationId, erro: error.message });
    return { gravou: false, motivo: "falha_de_escrita" };
  }

  if (!e.moverNoFunil) return { gravou: true, funil: null };
  return { gravou: true, funil: await levarAoFunil(admin, e) };
}

/** O efeito no negócio aberto mais recente do contato. Nunca lança: devolve o motivo. */
async function levarAoFunil(admin: SupabaseClient, e: EntradaDaSituacao): Promise<string> {
  if (!["agendou", "fechou", "nao_fechou"].includes(e.situacao)) return "sem_efeito";
  const { data: lead, error } = await admin
    .from("crm_leads")
    .select("id, valor_pelas_vendas")
    .eq("organization_id", e.organizationId)
    .eq("contact_id", e.contactId)
    .eq("status", "open")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string; valor_pelas_vendas: boolean }>();
  if (error) return "indisponivel";
  if (!lead) return "sem_negocio_aberto";

  try {
    if (e.situacao === "agendou") {
      const r = await moverLeadParaEtapaDeAgendamento(admin, {
        organizationId: e.organizationId,
        leadId: lead.id,
        transicao: "confirmed",
      });
      return r.motivo;
    }
    const actor: Actor =
      e.origem === "pessoa" && e.userId
        ? { type: "user", id: e.userId }
        : { type: "webhook_source", id: "followup-leitura-da-conversa" };
    const ctx = { organization_id: e.organizationId, actor, requestId: e.requestId };
    if (e.situacao === "fechou") {
      if (e.valorCents && !lead.valor_pelas_vendas) {
        await admin
          .from("crm_leads")
          .update({ value_cents: e.valorCents })
          .eq("id", lead.id)
          .eq("organization_id", e.organizationId);
      }
      await encerraDemanda(admin, ctx, {
        leadId: lead.id,
        desfecho: "won",
        motivo: null,
        razaoNaTimeline: "Fechou (follow-up de anúncios)",
      });
      return "ganho";
    }
    await encerraDemanda(admin, ctx, {
      leadId: lead.id,
      desfecho: "lost",
      motivo: e.motivoDaPerda || "other",
      razaoNaTimeline: "Não fechou (follow-up de anúncios)",
    });
    return "perdido";
  } catch (err) {
    logger.warn("[followup] efeito no funil não aplicado", {
      organization_id: e.organizationId,
      lead_id: lead.id,
      erro: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return "recusado";
  }
}
