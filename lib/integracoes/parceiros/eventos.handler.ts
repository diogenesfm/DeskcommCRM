/**
 * Programa de Parceiros — o consumidor dos avisos de etapa e as dependências
 * reais (banco e HTTP). A regra está em `eventos.ts`.
 *
 * Sai por rede de terceiro: registrado no fim da lista, depois de quem só
 * escreve no banco, e pulado em organização parada.
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { logger } from "@/lib/logger";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { createAdminClient } from "@/lib/supabase/admin";

import { configDosEventos, type ConfigDosEventos } from "./config";
import {
  EVENTOS_CONSUMIDOS,
  processarEventoDeEtapa,
  type CorpoDoEvento,
  type DepsDosEventos,
  type RegistroDoEvento,
} from "./eventos";
import { CAMPO_DO_CODIGO } from "./regras";

const KEY = "parceiros.avisos_de_etapa";
const TEMPO_MAXIMO_MS = 10_000;

export function depsDosEventosSupabase(admin: SupabaseClient, config: ConfigDosEventos): DepsDosEventos {
  const org = config.organizationId;
  return {
    agora: () => new Date(),
    novoId: () => randomUUID(),

    async lerLead(leadId) {
      const { data, error } = await admin
        .from("crm_leads")
        .select("contact_id, title, value_cents, lost_reason, crm_stages!crm_leads_stage_id_fkey(name, is_won, is_lost)")
        .eq("organization_id", org)
        .eq("id", leadId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const linha = data as unknown as {
        contact_id: string | null;
        title: string | null;
        value_cents: number | null;
        lost_reason: string | null;
        crm_stages: { name: string | null; is_won: boolean; is_lost: boolean } | null;
      };
      return {
        contactId: linha.contact_id,
        titulo: linha.title,
        valorCents: linha.value_cents,
        motivoDaPerda: linha.lost_reason,
        nomeDaEtapa: linha.crm_stages?.name ?? null,
        etapaGanha: linha.crm_stages?.is_won === true,
        etapaPerdida: linha.crm_stages?.is_lost === true,
      };
    },

    async lerAgendamento(agendamentoId) {
      const { data, error } = await admin
        .from("calendar_appointments")
        .select("contact_id")
        .eq("organization_id", org)
        .eq("id", agendamentoId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? { contactId: (data as { contact_id: string | null }).contact_id } : null;
    },

    async lerContato(contactId) {
      const { data, error } = await admin
        .from("contacts")
        .select("id, name, display_name, phone_number, custom_fields, tags, is_anonymized")
        .eq("organization_id", org)
        .eq("id", contactId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const c = data as {
        id: string;
        name: string | null;
        display_name: string | null;
        phone_number: string | null;
        custom_fields: Record<string, unknown> | null;
        tags: string[] | null;
        is_anonymized: boolean;
      };
      const codigo = c.custom_fields?.[CAMPO_DO_CODIGO];
      return {
        id: c.id,
        nome: nomeDoContato(c),
        telefone: c.phone_number,
        codigo: typeof codigo === "string" && codigo ? codigo : null,
        etiquetas: c.tags ?? [],
        anonimizado: c.is_anonymized === true,
      };
    },

    async registrar(contactId, corpo, origemEventoId) {
      const { data, error } = await admin
        .from("parceiros_eventos")
        .insert({
          organization_id: org,
          contact_id: contactId,
          tipo: corpo.tipo,
          corpo,
          origem_evento_id: origemEventoId,
          // O id da linha É o `evento_id` mandado ao Parceiros.
          id: corpo.evento_id,
        })
        .select("id, status, tentativas, corpo")
        .single();
      if (!error) return data as RegistroDoEvento;
      if (error.code !== "23505") throw new Error(error.message);
      const { data: existente, error: erroDaLeitura } = await admin
        .from("parceiros_eventos")
        .select("id, status, tentativas, corpo")
        .eq("organization_id", org)
        .eq("contact_id", contactId)
        .eq("tipo", corpo.tipo)
        .single();
      if (erroDaLeitura) throw new Error(erroDaLeitura.message);
      return existente as RegistroDoEvento;
    },

    async marcar(id, campos) {
      const { error } = await admin
        .from("parceiros_eventos")
        .update({ ...campos, updated_at: new Date().toISOString() })
        .eq("organization_id", org)
        .eq("id", id);
      if (error) throw new Error(error.message);
    },

    async postar(corpo: CorpoDoEvento) {
      const resposta = await fetch(config.url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-token-crm": config.token },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(TEMPO_MAXIMO_MS),
      });
      const texto = (await resposta.text().catch(() => "")).slice(0, 300);
      return { http: resposta.status, texto };
    },
  };
}

async function handle(row: EventRow): Promise<HandlerResult> {
  const config = configDosEventos();
  if (!config || config.organizationId !== row.organization_id) {
    return { consumer_key: KEY, status: "skipped", detail: "integracao_desligada_ou_outra_org" };
  }
  try {
    const desfecho = await processarEventoDeEtapa(depsDosEventosSupabase(createAdminClient(), config), {
      id: row.id,
      tipoDoEvento: row.event_type,
      entidadeId: row.entity_id,
      criadoEm: row.created_at,
    });
    switch (desfecho.tipo) {
      case "ignorado":
        return { consumer_key: KEY, status: "skipped", detail: desfecho.motivo };
      case "tentar_de_novo":
        return { consumer_key: KEY, status: "retry", retry_at: desfecho.quando.toISOString(), detail: "parceiros_sem_resposta" };
      default:
        return { consumer_key: KEY, status: "ok", detail: desfecho.tipo };
    }
  } catch (erro) {
    logger.warn("[parceiros] aviso de etapa não processado", {
      organizationId: row.organization_id,
      eventId: row.id,
      error: erro instanceof Error ? erro.message : String(erro),
    });
    return {
      consumer_key: KEY,
      status: "retry",
      retry_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      detail: "falha_ao_processar",
    };
  }
}

export const parceirosAvisosDeEtapaHandler: EventHandler = {
  key: KEY,
  naOrgParada: "pula",
  events: [...EVENTOS_CONSUMIDOS],
  handle,
};
