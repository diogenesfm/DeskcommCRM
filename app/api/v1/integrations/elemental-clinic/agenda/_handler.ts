/**
 * A PONTE DE AGENDA COM O ELEMENTAL CLINIC — a regra, sem HTTP.
 *
 * Contrato em `docs/specs/integracao-elemental-clinic-agenda.md`. Quem chama é
 * sempre o servidor do Elemental Clinic (EC): ele LÊ o que mudou aqui e ESCREVE
 * o que mudou lá. O CRM não chama o EC.
 *
 * Nada de regra de agenda nova: marcar, remarcar, registrar presença e cancelar
 * passam pelos MESMOS handlers da tela e do MCP. O que este módulo acrescenta é
 * só a tradução — achar (ou criar) o contato pelo telefone, reconhecer o
 * compromisso que já existe e devolver sempre a mesma forma de linha.
 *
 * ⚠️ O client é o ADMIN (ramo do token): toda query filtra `organization_id`, e
 * ele vem da linha do token, nunca do corpo.
 */
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import {
  alterarAgendamentoHandler,
  cancelarAgendamentoHandler,
  marcarAgendamentoHandler,
} from "@/app/api/v1/agenda/agendamentos/_handler";
import { createContactHandler } from "@/app/api/v1/contacts/_handler";
import { AUTORIDADE_LOCAL } from "@/lib/agenda/autoridade";
import { DURACAO_MAXIMA_MIN, DURACAO_MINIMA_MIN } from "@/lib/agenda/duracao-escolhida";
import { rotulosDosResponsaveisDaAgenda } from "@/lib/agenda/rotulos-dos-responsaveis";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { encontrarContatoPorTelefone } from "@/lib/channels/contato-por-telefone";
import { PHONE_REGEX } from "@/lib/schemas/contacts";

type SB = SupabaseClient;

/** Quem criou o contato, em `contacts.source`. */
export const ORIGEM_ELEMENTAL = "elemental_clinic";
export const MAXIMO_POR_PAGINA = 200;
export const MAXIMO_DE_IDS = 50;

const instante = z.string().datetime({ offset: true });
const duracao = z.number().int().min(DURACAO_MINIMA_MIN).max(DURACAO_MAXIMA_MIN);

export const lerMudancasSchema = z.object({
  /** Cursor: a última alteração já lida e o id dela (desempate no mesmo instante). */
  desde: instante.optional(),
  depois_de: z.string().uuid().optional(),
  /** Só compromissos que começam a partir daqui: o passado não migra. */
  a_partir_de: instante.optional(),
  limite: z.coerce.number().int().min(1).max(MAXIMO_POR_PAGINA).default(100),
  /** Releitura de compromissos conhecidos. Ignora o cursor e a data de corte. */
  ids: z
    .string()
    .transform((s) => s.split(",").filter(Boolean))
    .pipe(z.array(z.string().uuid()).min(1).max(MAXIMO_DE_IDS))
    .optional(),
});
export type LerMudancas = z.infer<typeof lerMudancasSchema>;

const contatoSchema = z.object({
  id: z.string().uuid().nullish(),
  nome: z.string().trim().min(1).max(200),
  telefone: z.string().regex(PHONE_REGEX).nullish(),
});

export const gravarSchema = z.discriminatedUnion("acao", [
  z.object({
    acao: z.literal("marcar"),
    event_type_id: z.string().uuid(),
    owner_user_id: z.string().uuid(),
    starts_at: instante,
    duration_minutes: duracao,
    confirmado: z.boolean().default(false),
    contato: contatoSchema,
  }),
  z.object({
    acao: z.literal("alterar"),
    id: z.string().uuid(),
    revision: z.number().int().nonnegative().optional(),
    starts_at: instante.optional(),
    duration_minutes: duracao.optional(),
    status: z.enum(["confirmed", "completed", "no_show"]).optional(),
  }),
  z.object({
    acao: z.literal("cancelar"),
    id: z.string().uuid(),
    revision: z.number().int().nonnegative().optional(),
    motivo: z.string().trim().min(3).max(500),
  }),
]);
export type Gravar = z.infer<typeof gravarSchema>;

const COLUNAS =
  "id, revision, status, starts_at, ends_at, time_zone, event_type_id, owner_user_id, contact_id, updated_at, cancellation_reason";

type Linha = {
  id: string;
  revision: number;
  status: string;
  starts_at: string;
  ends_at: string;
  time_zone: string;
  event_type_id: string | null;
  owner_user_id: string | null;
  contact_id: string | null;
  updated_at: string;
  cancellation_reason: string | null;
};

export type CompromissoDaPonte = Linha & {
  contato: { id: string; nome: string | null; telefone: string | null } | null;
};

function falhou(ctx: HandlerCtx, mensagem: string): ApiError {
  return new ApiError(500, "internal_error", undefined, ctx.requestId, mensagem);
}

/** Nome e telefone, e só: observação, título e e-mail não atravessam a ponte. */
async function comContato(supabase: SB, ctx: HandlerCtx, linhas: Linha[]): Promise<CompromissoDaPonte[]> {
  const ids = [...new Set(linhas.map((l) => l.contact_id).filter((id): id is string => !!id))];
  const contatos = new Map<string, NonNullable<CompromissoDaPonte["contato"]>>();
  if (ids.length > 0) {
    const { data, error } = await supabase
      .from("contacts")
      .select("id, name, display_name, phone_number")
      .eq("organization_id", ctx.organization_id)
      .in("id", ids);
    if (error) throw falhou(ctx, error.message);
    for (const c of (data ?? []) as Array<{
      id: string;
      name: string | null;
      display_name: string | null;
      phone_number: string | null;
    }>) {
      contatos.set(c.id, { id: c.id, nome: nomeDoContato(c), telefone: c.phone_number });
    }
  }
  // Campo a campo: coluna nova no `select` não vaza sozinha para fora.
  return linhas.map((l) => ({
    id: l.id,
    revision: Number(l.revision),
    status: l.status,
    starts_at: l.starts_at,
    ends_at: l.ends_at,
    time_zone: l.time_zone,
    event_type_id: l.event_type_id,
    owner_user_id: l.owner_user_id,
    contact_id: l.contact_id,
    updated_at: l.updated_at,
    cancellation_reason: l.cancellation_reason,
    contato: (l.contact_id && contatos.get(l.contact_id)) || null,
  }));
}

/**
 * O que mudou desde o cursor, na ordem `(updated_at, id)`.
 *
 * Fora daqui de propósito: bloqueio de serviço (não é de um cliente) e
 * compromisso de autoridade externa (a linha é espelho de outro sistema).
 */
export async function lerMudancas(supabase: SB, ctx: HandlerCtx, input: LerMudancas) {
  let consulta = supabase
    .from("calendar_appointments")
    .select(COLUNAS)
    .eq("organization_id", ctx.organization_id)
    .eq("service_block", false)
    .eq("authority", AUTORIDADE_LOCAL);

  if (input.ids) {
    consulta = consulta.in("id", input.ids);
  } else {
    if (input.a_partir_de) consulta = consulta.gte("starts_at", input.a_partir_de);
    if (input.desde && input.depois_de) {
      // Os dois valores já passaram pelo Zod (instante ISO e uuid): nada aqui
      // carrega vírgula ou parêntese que mude a expressão do PostgREST.
      consulta = consulta.or(
        `updated_at.gt.${input.desde},and(updated_at.eq.${input.desde},id.gt.${input.depois_de})`,
      );
    } else if (input.desde) {
      consulta = consulta.gte("updated_at", input.desde);
    }
  }

  const { data, error } = await consulta
    .order("updated_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(input.limite + 1);
  if (error) throw falhou(ctx, error.message);

  const lidas = (data ?? []) as unknown as Linha[];
  const pagina = lidas.slice(0, input.limite);
  const ultima = pagina.at(-1);
  return {
    organizacao: ctx.organization_id,
    compromissos: await comContato(supabase, ctx, pagina),
    cursor: ultima ? { desde: ultima.updated_at, depois_de: ultima.id } : null,
    tem_mais: lidas.length > input.limite,
  };
}

/** Tipos de atendimento e pessoas com agenda, para o EC montar o de-para. */
export async function lerCatalogo(supabase: SB, ctx: HandlerCtx) {
  const [tipos, membros] = await Promise.all([
    supabase
      .from("calendar_event_types")
      .select("id, name, duration_minutes, is_active, service_enabled, external_provider, reminder_enabled, requires_confirmation")
      .eq("organization_id", ctx.organization_id)
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", ctx.organization_id)
      .is("revoked_at", null)
      .order("created_at", { ascending: true }),
  ]);
  if (tipos.error) throw falhou(ctx, tipos.error.message);
  if (membros.error) throw falhou(ctx, membros.error.message);

  const ids = ((membros.data ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);
  const rotulos = await rotulosDosResponsaveisDaAgenda(ids);
  return {
    organizacao: ctx.organization_id,
    tipos: ((tipos.data ?? []) as Array<Record<string, unknown>>)
      // Serviço com programação própria decide duração e vaga sozinho, e tipo de
      // sistema externo não aceita marcação daqui: nenhum dos dois espelha o EC.
      .filter((t) => !t.service_enabled && !t.external_provider)
      .map((t) => ({
        id: t.id,
        nome: t.name,
        duracao_min: t.duration_minutes,
        lembrete_ligado: t.reminder_enabled === true,
        precisa_confirmar: t.requires_confirmation === true,
      })),
    pessoas: ids.map((id) => ({ id, nome: rotulos.get(id)?.display_label ?? id })),
  };
}

async function contatoVivo(supabase: SB, ctx: HandlerCtx, id: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("contacts")
    .select("id, is_merged_into")
    .eq("organization_id", ctx.organization_id)
    .eq("id", id)
    .maybeSingle();
  if (error) throw falhou(ctx, error.message);
  const c = data as { id: string; is_merged_into: string | null } | null;
  // Fundido: quem vale é o vencedor da fusão.
  return c ? (c.is_merged_into ?? c.id) : null;
}

/** O contato já ligado, o do telefone (com ou sem o nono dígito), ou um novo. */
async function resolverContato(
  supabase: SB,
  ctx: HandlerCtx,
  contato: z.infer<typeof contatoSchema>,
): Promise<string> {
  if (contato.id) {
    const vivo = await contatoVivo(supabase, ctx, contato.id);
    if (vivo) return vivo;
  }
  if (contato.telefone) {
    const achado = await encontrarContatoPorTelefone(supabase, ctx.organization_id, contato.telefone);
    if (achado) return achado.id;
  }
  try {
    const { contact } = await createContactHandler(
      supabase,
      ctx,
      {
        name: contato.nome,
        ...(contato.telefone ? { phone_number: contato.telefone } : {}),
        source: ORIGEM_ELEMENTAL,
      },
      undefined,
      { porta: "integracao" },
    );
    return contact.id;
  } catch (err) {
    // Outro caminho criou o mesmo telefone entre a busca e a gravação.
    const id = err instanceof ApiError && err.status === 409 ? idDoConflito(err.details) : null;
    if (id) return id;
    throw err;
  }
}

function idDoConflito(details: unknown): string | null {
  const id = (details as { contact_id?: unknown } | null | undefined)?.contact_id;
  return typeof id === "string" ? id : null;
}

async function reler(supabase: SB, ctx: HandlerCtx, id: string): Promise<CompromissoDaPonte> {
  const { compromissos } = await lerMudancas(supabase, ctx, { ids: [id], limite: 1 });
  const c = compromissos[0];
  if (!c) throw new ApiError(404, "not_found", undefined, ctx.requestId, "Agendamento não encontrado.");
  return c;
}

/** O mesmo contato, com a mesma pessoa, na mesma hora: é o mesmo compromisso. */
async function jaMarcado(
  supabase: SB,
  ctx: HandlerCtx,
  args: { contactId: string; ownerId: string; startsAt: string },
): Promise<string | null> {
  const { data, error } = await supabase
    .from("calendar_appointments")
    .select("id")
    .eq("organization_id", ctx.organization_id)
    .eq("service_block", false)
    .eq("authority", AUTORIDADE_LOCAL)
    .eq("owner_user_id", args.ownerId)
    .eq("contact_id", args.contactId)
    .eq("starts_at", args.startsAt)
    .in("status", ["pending", "confirmed"])
    .limit(1);
  if (error) throw falhou(ctx, error.message);
  return ((data ?? []) as Array<{ id: string }>)[0]?.id ?? null;
}

export async function gravar(
  supabase: SB,
  ctxDaRota: HandlerCtx,
  input: Gravar,
): Promise<{ compromisso: CompromissoDaPonte; ja_existia: boolean }> {
  const ctx: HandlerCtx = { ...ctxDaRota, espelhoDeAgenda: true };
  // A chave de idempotência é da CRIAÇÃO. A alteração se protege pela revisão.
  const semChave: HandlerCtx = { ...ctx, idempotencyKey: undefined };

  if (input.acao === "cancelar") {
    const r = await cancelarAgendamentoHandler(supabase, semChave, {
      id: input.id,
      revision: input.revision,
      reason: input.motivo,
    });
    return { compromisso: await reler(supabase, ctx, input.id), ja_existia: r.ja_estava === true };
  }

  if (input.acao === "alterar") {
    await alterarAgendamentoHandler(supabase, semChave, {
      id: input.id,
      revision: input.revision,
      starts_at: input.starts_at,
      duration_minutes: input.duration_minutes,
      status: input.status,
    });
    return { compromisso: await reler(supabase, ctx, input.id), ja_existia: false };
  }

  // O responsável tem de ser membro ATIVO da organização do token.
  const { data: membro, error: erroMembro } = await supabase
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", ctx.organization_id)
    .eq("user_id", input.owner_user_id)
    .is("revoked_at", null)
    .maybeSingle();
  if (erroMembro) throw falhou(ctx, erroMembro.message);
  if (!membro) {
    throw new ApiError(422, "agenda_sem_responsavel", undefined, ctx.requestId,
      "O responsável escolhido não faz parte desta organização.");
  }

  const contactId = await resolverContato(supabase, ctx, input.contato);
  const startsAt = new Date(input.starts_at).toISOString();
  const existente = await jaMarcado(supabase, ctx, { contactId, ownerId: input.owner_user_id, startsAt });
  if (existente) return { compromisso: await reler(supabase, ctx, existente), ja_existia: true };

  const criado = await marcarAgendamentoHandler(supabase, ctx, {
    event_type_id: input.event_type_id,
    owner_user_id: input.owner_user_id,
    contact_id: contactId,
    starts_at: startsAt,
    duration_minutes: input.duration_minutes,
  });
  const id = String(criado.id);
  if (input.confirmado && criado.status === "pending") {
    await alterarAgendamentoHandler(supabase, semChave, { id, status: "confirmed" });
  }
  return { compromisso: await reler(supabase, ctx, id), ja_existia: false };
}
