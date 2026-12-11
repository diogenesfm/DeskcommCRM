/**
 * O consumidor da leitura da conversa (docs/specs/followup-de-anuncios.md, seção 2).
 *
 * Toda mensagem que a EQUIPE manda (pela tela, pelo celular ou pelo agente)
 * passa por `lerMensagemDaEquipe`. Se ela diz que o orçamento foi enviado, que a
 * consulta foi agendada ou que o pagamento foi confirmado, a situação do contato
 * avança — sem passar por cima de quem marcou à mão.
 *
 * Escrita curta no banco; o efeito no funil (quando ligado) usa os caminhos que
 * o CRM já tem, e as conversões saem pelos consumidores de `lead.*` que já
 * existem. Mensagem do cliente não é lida aqui.
 */
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { lerConfig } from "./config";
import { lerMensagemDaEquipe } from "./leitura";
import { gravarSituacao } from "./situacao";

const KEY = "followup.leitura_da_conversa";
const pular = (detail: string): HandlerResult => ({ consumer_key: KEY, status: "skipped", detail });

export const leituraDaConversaHandler: EventHandler = {
  key: KEY,
  events: ["message.sent", "message.outbound", "message.sending"],
  naOrgParada: "roda",
  async handle(row: EventRow): Promise<HandlerResult> {
    const payload = row.payload ?? {};
    if (payload.direction !== "outbound") return pular("nao_e_da_equipe");
    if (payload.type && payload.type !== "text") return pular("sem_texto");
    const messageId = typeof payload.message_id === "string" ? payload.message_id : null;
    if (!messageId) return pular("sem_mensagem");

    const admin = createAdminClient();
    const { data: msg, error } = await admin
      .from("messages")
      .select("id, body, contact_id, conversation_id, created_at, conversations!inner(is_group)")
      .eq("id", messageId)
      .eq("organization_id", row.organization_id)
      .maybeSingle<{
        id: string;
        body: string | null;
        contact_id: string | null;
        conversation_id: string;
        created_at: string;
        conversations: { is_group: boolean } | { is_group: boolean }[];
      }>();
    if (error) return { consumer_key: KEY, status: "error", detail: "mensagem_nao_lida" };
    if (!msg || !msg.contact_id) return pular("sem_contato");
    const conversa = Array.isArray(msg.conversations) ? msg.conversations[0] : msg.conversations;
    if (conversa?.is_group) return pular("grupo");

    let cfg;
    try {
      cfg = await lerConfig(admin, row.organization_id);
    } catch {
      return { consumer_key: KEY, status: "error", detail: "config_nao_lida" };
    }
    if (!cfg.leitura_automatica) return pular("leitura_desligada");

    const leitura = lerMensagemDaEquipe(msg.body, new Date(msg.created_at), cfg.tz);
    if (!leitura) return pular("nada_a_ler");

    const r = await gravarSituacao(admin, {
      organizationId: row.organization_id,
      contactId: msg.contact_id,
      situacao: leitura.situacao,
      origem: "leitura",
      messageId: msg.id,
      valorCents: leitura.valorCents,
      valorTexto: leitura.valorTexto,
      consultaEm: leitura.consultaEm,
      requestId: `followup-leitura:${row.id}`,
      moverNoFunil: cfg.mover_no_funil,
    });
    if (!r.gravou) {
      return r.motivo === "falha_de_escrita"
        ? { consumer_key: KEY, status: "error", detail: r.motivo }
        : pular(r.motivo);
    }
    return { consumer_key: KEY, status: "ok", detail: `${leitura.situacao}${r.funil ? `:${r.funil}` : ""}` };
  },
};
