/**
 * MCP — MENSAGENS AGENDADAS (texto ou mídia, envio único ou rotina).
 *
 * São a porta de WIRE da mesma tabela que o Inbox usa (#3118): a linha é a
 * mesma, o cron é o mesmo (`api/v1/cron/mensagens-agendadas`) e o envio sai pelo
 * mesmo `sendMessageHandler`. Por isso valem, na hora do envio, as mesmas
 * guardas: modo de teste do canal, contato que pediu para não receber, janela
 * do canal oficial, anti-ban e o autor ainda ser da equipe.
 *
 * QUEM AGENDOU: um token é integração, não pessoa (`deriveActor`). O autor
 * gravado é quem PROVISIONOU o token (`api_tokens.created_by`); o cron confere
 * na hora do envio se essa pessoa ainda é da equipe (`autorAindaTemAcesso`).
 * Token sem pessoa por trás (token de módulo) não agenda.
 *
 * CONEXÃO PRIVADA: integração não enxerga conversa de conexão privada
 * (`atorSemAcessoAoPrivado`), então também não agenda, não lista e não cancela
 * nela — a mesma régua de `crm_list_conversations`.
 *
 * O motor do agente NÃO monta agendar e cancelar num turno
 * (`ferramentas-do-harness.ts`): no atendimento, a IA responde na hora pela
 * `send_message`. Estas servem a quem integra por fora (Claude, outra IA, n8n).
 */
import { z } from "zod";

import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import {
  atorSemAcessoAoPrivado,
  conexaoEhPrivada,
  idsDeConexoesPrivadas,
} from "@/lib/channels/acesso-ao-canal";
import { RECORRENCIAS, partesNoFuso } from "@/lib/agendamento-mensagem/recorrencia";
import {
  horarioNoFuturo,
  motivoRegraInvalida,
  primeiraOcorrenciaIso,
  regraDoCorpo,
} from "@/lib/agendamento-mensagem/schema";
import { McpAuthError } from "../auth";
import { enviarComChave } from "../idempotencia-da-ferramenta";
import type { McpContext, McpToolDefinition } from "../types";

const FUSO_PADRAO = "America/Sao_Paulo";
const TIPOS = ["text", "image", "video", "document", "audio"] as const;
const dataLocal = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "use AAAA-MM-DDTHH:mm");

const COLUNAS =
  "id, conversation_id, title, body, tipo, media_url, media_filename, scheduled_at, status, se_desconectado, motivo, recorrencia, intervalo_dias, inicio_local, termino_local, tz, created_at";

/** Erro que o modelo lê e consegue corrigir: diz o campo e o que fazer. */
function recusa(mensagem: string, requestId: string): ApiError {
  return new ApiError(422, "validation_failed", undefined, requestId, mensagem);
}

function naoEncontrado(mensagem: string, requestId: string): ApiError {
  return new ApiError(404, "not_found", undefined, requestId, mensagem);
}

const doisDigitos = (n: number) => String(n).padStart(2, "0");

/**
 * "Daqui N minutos" como hora de parede no fuso, arredondando para o próximo
 * minuto cheio: o agendamento não tem segundos, e sem arredondar para cima
 * "daqui 1 minuto" às 10:00:50 cairia às 10:01, já quase no passado.
 */
export function inicioLocalDaquiA(minutos: number, tz: string, agora: Date = new Date()): string {
  const alvo = new Date(agora.getTime() + minutos * 60_000);
  if (alvo.getSeconds() > 0 || alvo.getMilliseconds() > 0) {
    alvo.setSeconds(0, 0);
    alvo.setTime(alvo.getTime() + 60_000);
  }
  const p = partesNoFuso(alvo, tz);
  return `${p.ano}-${doisDigitos(p.mes)}-${doisDigitos(p.dia)}T${doisDigitos(p.hora)}:${doisDigitos(p.minuto)}`;
}

function fusoValido(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Quem responde pelo agendamento: a pessoa que provisionou o token. */
async function autorDoToken(ctx: McpContext): Promise<string> {
  const { data, error } = await ctx.supabase
    .from("api_tokens")
    .select("created_by")
    .eq("id", ctx.apiTokenId)
    .eq("organization_id", ctx.organizationId)
    .maybeSingle();
  if (error) throw new Error(`leitura_do_token_falhou: ${error.message}`);
  const autor = (data as { created_by?: string | null } | null)?.created_by ?? null;
  if (!autor) {
    throw new McpAuthError(
      -32002,
      403,
      "forbidden: este token não tem uma pessoa da equipe por trás (token de módulo). Agendamento precisa de um autor.",
      "forbidden",
    );
  }
  return autor;
}

interface ConversaAlvo {
  id: string;
  contact_id: string;
  channel_session_id: string;
}

/**
 * A conversa existe, é desta organização, está no escopo do turno e não é de
 * conexão privada para uma integração. Qualquer "não" vira o MESMO "não
 * encontrada": dizer "existe, mas é privada" já vazaria a existência.
 */
async function conversaAlcancavel(ctx: McpContext, conversationId: string): Promise<ConversaAlvo> {
  const naoEncontrada = () =>
    naoEncontrado(
      "Conversa não encontrada. Use crm_list_conversations para achar o conversation_id.",
      ctx.requestId,
    );
  const { data, error } = await ctx.supabase
    .from("conversations")
    .select("id, contact_id, channel_session_id")
    .eq("id", conversationId)
    .eq("organization_id", ctx.organizationId)
    .maybeSingle();
  if (error) throw new Error(`leitura_da_conversa_falhou: ${error.message}`);
  const c = data as ConversaAlvo | null;
  if (!c?.contact_id || !c.channel_session_id) throw naoEncontrada();
  if (ctx.contatoDoTurno && c.contact_id !== ctx.contatoDoTurno) throw naoEncontrada();
  if (
    atorSemAcessoAoPrivado(ctx.actor) &&
    (await conexaoEhPrivada(ctx.supabase, ctx.organizationId, c.channel_session_id))
  ) {
    throw naoEncontrada();
  }
  return c;
}

// ─── crm_schedule_message ────────────────────────────────────────────────────

const agendarShape = {
  conversation_id: z
    .string()
    .uuid()
    .describe("Conversa de onde a mensagem sai (crm_list_conversations)."),
  body: z
    .string()
    .max(4096)
    .optional()
    .describe(
      "Texto ou legenda. Formatação do WhatsApp: *negrito* _itálico_ ~tachado~, listas '1. ' e '- '. Sem sublinhado.",
    ),
  title: z.string().max(120).optional().describe("Título interno."),
  type: z.enum(TIPOS).optional().default("text"),
  media_url: z
    .string()
    .url()
    .optional()
    .describe("Link público do arquivo, baixado na hora do envio."),
  media_storage_path: z
    .string()
    .optional()
    .describe("storage_path de POST /api/v1/conversations/{id}/media; dispensa media_url."),
  media_filename: z.string().max(255).optional(),
  media_mime: z.string().max(120).optional(),
  inicio_local: dataLocal
    .optional()
    .describe("AAAA-MM-DDTHH:mm no fuso tz. Ou isto ou in_minutes."),
  in_minutes: z
    .number()
    .int()
    .min(1)
    .max(60 * 24 * 365)
    .optional()
    .describe("Daqui a N minutos. Use se não souber a data de hoje."),
  tz: z.string().max(64).optional().default(FUSO_PADRAO),
  recorrencia: z
    .enum(RECORRENCIAS)
    .optional()
    .default("nenhuma")
    .describe("Rotina; nenhuma = envio único."),
  intervalo_dias: z.number().int().min(1).max(365).optional(),
  termino_local: dataLocal.optional().describe("Fim da rotina."),
  se_desconectado: z
    .enum(["esperar", "cancelar"])
    .optional()
    .default("esperar")
    .describe("Número fora do ar na hora."),
  idempotency_key: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Evita agendar em dobro num retry (24h)."),
};

export const crmScheduleMessage: McpToolDefinition<typeof agendarShape> = {
  name: "crm_schedule_message",
  description:
    "Agenda mensagem de WhatsApp (texto ou mídia) numa conversa existente, uma vez ou como rotina. " +
    "Na hora, valem as regras do CRM: canal em modo de teste só envia para número autorizado.",
  inputSchema: agendarShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  // Nome de arquivo e caminho podem carregar o nome do cliente; a auditoria é só de acréscimo.
  redigirParaAuditoria: (args) => ({
    ...args,
    ...(args.media_filename === undefined ? {} : { media_filename: "[redigido]" }),
    ...(args.media_storage_path === undefined ? {} : { media_storage_path: "[redigido]" }),
  }),
  handler: async (input, ctx) => {
    const tipo = input.type ?? "text";
    const body = input.body ?? "";
    if (tipo === "text" && !body.trim())
      throw recusa("body é obrigatório para mensagem de texto.", ctx.requestId);
    if (tipo !== "text" && !input.media_url && !input.media_storage_path) {
      throw recusa(
        "Para image, video, document ou audio, informe media_url (link público) ou media_storage_path.",
        ctx.requestId,
      );
    }
    if (tipo === "text" && (input.media_url || input.media_storage_path)) {
      throw recusa(
        "Arquivo informado com type=text. Use type image, video, document ou audio.",
        ctx.requestId,
      );
    }
    if (Boolean(input.inicio_local) === Boolean(input.in_minutes)) {
      throw recusa(
        "Informe inicio_local (AAAA-MM-DDTHH:mm) OU in_minutes, um dos dois.",
        ctx.requestId,
      );
    }
    const tz = input.tz ?? FUSO_PADRAO;
    if (!fusoValido(tz))
      throw recusa(`Fuso inválido: use um fuso IANA, como ${FUSO_PADRAO}.`, ctx.requestId);
    const recorrencia = input.recorrencia ?? "nenhuma";
    if (recorrencia === "a_cada_n_dias" && !input.intervalo_dias)
      throw recusa("Com a_cada_n_dias, informe intervalo_dias.", ctx.requestId);

    const inicioLocal = input.inicio_local ?? inicioLocalDaquiA(input.in_minutes as number, tz);
    const regra = regraDoCorpo({
      recorrencia,
      intervalo_dias: recorrencia === "a_cada_n_dias" ? input.intervalo_dias : null,
      inicio_local: inicioLocal,
      termino_local: input.termino_local ?? null,
      tz,
    });
    const motivo = motivoRegraInvalida(regra);
    if (motivo) throw recusa(`Recorrência ou datas inválidas (${motivo}).`, ctx.requestId);
    const scheduledAt = primeiraOcorrenciaIso(regra);
    if (!horarioNoFuturo(scheduledAt)) {
      throw recusa(
        `O horário ${inicioLocal} (${tz}) já passou. Escolha um horário no futuro ou use in_minutes.`,
        ctx.requestId,
      );
    }

    return enviarComChave({
      ctx,
      endpoint: "mcp:crm_schedule_message",
      argumentos: input,
      executar: async () => {
        const conversa = await conversaAlcancavel(ctx, input.conversation_id);
        const autor = await autorDoToken(ctx);
        const { data, error } = await ctx.supabase
          .from("mensagens_agendadas")
          .insert({
            organization_id: ctx.organizationId,
            conversation_id: conversa.id,
            contact_id: conversa.contact_id,
            channel_session_id: conversa.channel_session_id,
            title: input.title?.trim() || null,
            body,
            tipo,
            media_url: input.media_url ?? null,
            media_storage_path: input.media_storage_path ?? null,
            media_filename: input.media_filename ?? null,
            media_mime: input.media_mime ?? null,
            scheduled_at: scheduledAt,
            recorrencia,
            intervalo_dias: recorrencia === "a_cada_n_dias" ? (input.intervalo_dias ?? null) : null,
            inicio_local: inicioLocal,
            termino_local: input.termino_local ?? null,
            tz,
            se_desconectado: input.se_desconectado ?? "esperar",
            created_by_user_id: autor,
          })
          .select("id, scheduled_at, status")
          .single();
        if (error || !data)
          throw new Error(`agendamento_nao_criado: ${error?.message ?? "sem linha"}`);
        const criado = data as { id: string; scheduled_at: string; status: string };

        void audit({
          action: "scheduled_message.created",
          organizationId: ctx.organizationId,
          actorUserId: autor,
          resourceType: "mensagens_agendadas",
          resourceId: criado.id,
          requestId: ctx.requestId,
          metadata: {
            conversation_id: conversa.id,
            scheduled_at: scheduledAt,
            recorrencia,
            tipo,
            via: "mcp",
            api_token_id: ctx.apiTokenId,
          },
        });
        return {
          scheduled_message_id: criado.id,
          status: criado.status,
          scheduled_at: criado.scheduled_at,
          inicio_local: inicioLocal,
          tz,
          recorrencia,
          tipo,
        };
      },
    });
  },
};

// ─── crm_list_scheduled_messages ─────────────────────────────────────────────

const listarShape = {
  conversation_id: z.string().uuid().optional(),
  status: z
    .enum(["agendada", "encaminhada", "falhou", "cancelada"])
    .optional()
    .describe("agendada = pendente."),
  limit: z.number().int().min(1).max(50).optional().default(20),
};

export const crmListScheduledMessages: McpToolDefinition<typeof listarShape> = {
  name: "crm_list_scheduled_messages",
  description: "Lista mensagens agendadas e rotinas, com próximo envio, status e motivo de falha.",
  inputSchema: listarShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    let consulta = ctx.supabase
      .from("mensagens_agendadas")
      .select(COLUNAS)
      .eq("organization_id", ctx.organizationId)
      .order("scheduled_at", { ascending: input.status === "agendada" })
      .limit(input.limit ?? 20);
    if (input.conversation_id) consulta = consulta.eq("conversation_id", input.conversation_id);
    if (input.status) consulta = consulta.eq("status", input.status);
    if (ctx.contatoDoTurno) consulta = consulta.eq("contact_id", ctx.contatoDoTurno);
    if (atorSemAcessoAoPrivado(ctx.actor)) {
      const privadas = await idsDeConexoesPrivadas(ctx.supabase, ctx.organizationId);
      if (privadas.length)
        consulta = consulta.not("channel_session_id", "in", `(${privadas.join(",")})`);
    }
    const { data, error } = await consulta;
    if (error) throw new Error(`lista_de_agendamentos_falhou: ${error.message}`);
    return { scheduled_messages: data ?? [] };
  },
};

// ─── crm_cancel_scheduled_message ────────────────────────────────────────────

const cancelarShape = {
  scheduled_message_id: z.string().uuid(),
};

export const crmCancelScheduledMessage: McpToolDefinition<typeof cancelarShape> = {
  name: "crm_cancel_scheduled_message",
  description: "Cancela mensagem agendada que ainda não saiu; numa rotina, as próximas vezes.",
  inputSchema: cancelarShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const sumiu = () =>
      naoEncontrado("Agendamento não encontrado, já terminado ou saindo agora.", ctx.requestId);
    const { data: linha, error: erroLeitura } = await ctx.supabase
      .from("mensagens_agendadas")
      .select("id, conversation_id")
      .eq("id", input.scheduled_message_id)
      .eq("organization_id", ctx.organizationId)
      .maybeSingle();
    if (erroLeitura) throw new Error(`leitura_do_agendamento_falhou: ${erroLeitura.message}`);
    if (!linha) throw sumiu();
    // Mesma régua do agendar: conversa fora do escopo ou privada = não encontrado.
    await conversaAlcancavel(ctx, (linha as { conversation_id: string }).conversation_id).catch(
      () => {
        throw sumiu();
      },
    );

    // Só o que ainda não saiu e não está sendo enviado agora (trava do cron).
    const { data, error } = await ctx.supabase
      .from("mensagens_agendadas")
      .update({
        status: "cancelada",
        motivo: "cancelada_pelo_atendente",
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.scheduled_message_id)
      .eq("organization_id", ctx.organizationId)
      .eq("status", "agendada")
      .or(`claimed_until.is.null,claimed_until.lt.${new Date().toISOString()}`)
      .select("id");
    if (error) throw new Error(`cancelamento_falhou: ${error.message}`);
    if (!data?.length) throw sumiu();

    void audit({
      action: "scheduled_message.cancelled",
      organizationId: ctx.organizationId,
      resourceType: "mensagens_agendadas",
      resourceId: input.scheduled_message_id,
      requestId: ctx.requestId,
      metadata: { via: "mcp", api_token_id: ctx.apiTokenId },
    });
    return { scheduled_message_id: input.scheduled_message_id, status: "cancelada" };
  },
};
