/**
 * PERMISSÃO POR CANAL — o lado da aplicação.
 *
 * A regra mora no banco (migration 9515, políticas restritivas): quem lê com a
 * sessão da pessoa não enxerga o que não pode. Este módulo é o que a aplicação
 * pergunta ANTES de agir, para dar a resposta certa em vez de um erro genérico
 * da RLS: o envio (403 antes de tocar o canal), a auditoria do admin que abre um
 * canal privado sem convite e a tela "Quem acessa esta conexão".
 *
 * `fn_acesso_ao_canal` responde por `auth.uid()`. Pelo cliente de service role
 * (MCP, token `dsk_…`, worker) não há sessão, ela devolve zero linhas, e estas
 * funções não vetam nada: esses caminhos são a fatia 3 do desenho
 * (docs/specs/permissao-por-canal.md).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { traduzir } from "@/lib/i18n/dicionario";

export type EstadoDoCanal = "aberta" | "restrita" | "privada";

export interface AcessoAoCanal {
  estado: EstadoDoCanal;
  can_view: boolean;
  can_reply: boolean;
  can_export: boolean;
  /** O admin vendo uma conexão privada para a qual não foi convidado. */
  via_admin: boolean;
}

/** O que a pessoa da sessão pode nesta conexão, ou `null` quando não há sessão (service role). */
export async function acessoAoCanal(
  supabase: SupabaseClient,
  organizationId: string,
  canalId: string,
): Promise<AcessoAoCanal | null> {
  const { data, error } = await supabase.rpc("fn_acesso_ao_canal", { p_org: organizationId, p_canal: canalId });
  if (error) throw error;
  const linha = (data as AcessoAoCanal[] | null)?.[0];
  return linha ?? null;
}

export const SEM_PERMISSAO_DE_RESPOSTA = "sem_permissao_de_resposta";
export const SEM_PERMISSAO_DE_EXPORTAR = "sem_permissao_de_exportar";

/**
 * Recusa o envio de quem não pode responder por esta conexão. Só a pessoa
 * (`actor.type === "user"`) é conferida: IA, automação e campanha não têm
 * convite, e a conexão delas é escolha de quem as configurou.
 */
export async function assertPodeResponderPeloCanal(
  supabase: SupabaseClient,
  ctx: HandlerCtx,
  canalId: string | null | undefined,
): Promise<void> {
  if (!canalId || ctx.actor.type !== "user") return;
  const acesso = await acessoAoCanal(supabase, ctx.organization_id, canalId);
  if (acesso && !acesso.can_reply) {
    throw new ApiError(
      403,
      SEM_PERMISSAO_DE_RESPOSTA,
      undefined,
      ctx.requestId,
      TEXTO_SEM_PERMISSAO_DE_RESPOSTA,
    );
  }
}

export const TEXTO_SEM_PERMISSAO_DE_RESPOSTA =
  "Você não tem permissão para responder por esta conexão. Peça ao administrador.";

/**
 * A pessoa da sessão pode responder por esta conexão? Para quem vai ESCREVER com
 * o service role em nome dela (agendar, editar e reenviar agendamento), onde a
 * RLS não confere mais nada. Falha FECHADA: erro ou resposta vazia é "não".
 */
export async function sessaoPodeResponderPeloCanal(
  sessao: SupabaseClient,
  organizationId: string,
  canalId: string | null | undefined,
): Promise<boolean> {
  if (!canalId) return false;
  try {
    return (await acessoAoCanal(sessao, organizationId, canalId))?.can_reply === true;
  } catch {
    return false;
  }
}

/** Uma vez por pessoa, conversa e janela: abrir a mesma conversa dez vezes não são dez linhas. */
const JANELA_DA_AUDITORIA_MS = 60 * 60 * 1000;
const jaRegistrado = new Map<string, number>();

/**
 * O admin abriu conversa de conexão privada sem ser convidado: registra na
 * auditoria (`channel.private_admin_access`). Devolve `true` quando o acesso é
 * administrativo, para a tela poder avisar.
 */
export async function registrarAcessoDoAdminAoPrivado(
  supabase: SupabaseClient,
  args: { organizationId: string; userId: string; canalId: string | null | undefined; conversaId: string; requestId?: string },
  agora: () => number = Date.now,
): Promise<boolean> {
  if (!args.canalId) return false;
  const acesso = await acessoAoCanal(supabase, args.organizationId, args.canalId);
  if (!acesso?.via_admin) return false;
  const chave = `${args.userId}:${args.conversaId}`;
  const ultimo = jaRegistrado.get(chave);
  const t = agora();
  if (ultimo === undefined || t - ultimo >= JANELA_DA_AUDITORIA_MS) {
    jaRegistrado.set(chave, t);
    await audit({
      action: "channel.private_admin_access",
      actorUserId: args.userId,
      organizationId: args.organizationId,
      resourceType: "conversation",
      resourceId: args.conversaId,
      requestId: args.requestId,
      metadata: { channel_session_id: args.canalId },
    });
  }
  return true;
}

/** Só para testes. */
export function __limparRegistrosDaAuditoria(): void {
  jaRegistrado.clear();
}

// ---------------------------------------------------------------------------
// Integrações (token `dsk_…`, MCP, módulos): nunca veem conexão PRIVADA
// ---------------------------------------------------------------------------
//
// O token é da ORGANIZAÇÃO, não de uma pessoa: não tem convite, e a conexão
// privada existe justamente para ficar fora do alcance de quem não foi
// convidado (o WhatsApp pessoal do dono). Conexão restrita continua visível à
// integração, como antes: restringir é sobre pessoas da equipe.
//
// A exceção é o MOTOR do agente (`ai_agent` SEM `api_token_id`): ele só chega a
// uma conversa pelo turno que está atendendo nela, e precisa ler o histórico
// para responder. Mesmo ele não ENUMERA (listar e contar escondem a privada de
// todo ator que não é pessoa).

type AtorQualquer = HandlerCtx["actor"];

/** Ator que não é pessoa: as listas e contagens escondem a conexão privada dele. */
export function atorDeServico(actor: AtorQualquer): boolean {
  return actor.type !== "user";
}

/** Abrir pelo id: só o motor do agente (atendendo a conversa) passa. */
export function atorSemAcessoAoPrivado(actor: AtorQualquer): boolean {
  if (actor.type === "user") return false;
  if (actor.type === "ai_agent" && !actor.api_token_id) return false;
  return true;
}

/**
 * Ids das conexões privadas da organização que as integrações NÃO leem (a que o
 * admin liberou em `integracoes_leem` fica de fora). Pelo cliente de service role a
 * RLS não filtra: a organização é filtrada à mão. São poucas por construção
 * (uma por número), e o teto só existe para a URL nunca estourar.
 */
export async function idsDeConexoesPrivadas(supabase: SupabaseClient, organizationId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("channel_sessions")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("is_private", true)
    .eq("integracoes_leem", false)
    .limit(200);
  if (error) throw error;
  return ((data ?? []) as Array<{ id: string }>).map((c) => c.id);
}

/** Privada e não liberada para leitura das integrações? Falha fechada: erro de leitura conta como privada. */
export async function conexaoEhPrivada(
  supabase: SupabaseClient,
  organizationId: string,
  canalId: string | null | undefined,
): Promise<boolean> {
  if (!canalId) return false;
  const { data, error } = await supabase
    .from("channel_sessions")
    .select("is_private, integracoes_leem")
    .eq("id", canalId)
    .eq("organization_id", organizationId)
    .limit(1);
  if (error) return true;
  const canal = ((data ?? []) as Array<{ is_private?: boolean; integracoes_leem?: boolean }>)[0];
  return Boolean(canal?.is_private) && canal?.integracoes_leem !== true;
}

/** O filtro do PostgREST que esconde as conexões privadas sem perder conversa sem conexão. */
export function filtroSemConexoesPrivadas(ids: readonly string[]): string | null {
  if (ids.length === 0) return null;
  return `channel_session_id.is.null,channel_session_id.not.in.(${ids.join(",")})`;
}

/**
 * Integração de fora (token `dsk_…`, MCP, módulo): só ENVIA pela conexão
 * privada que o admin liberou (`integracoes_enviam`). Automação, campanha e o
 * motor do agente seguem: quem os liga é o admin, na própria conexão.
 */
export function atorDeIntegracao(actor: AtorQualquer): boolean {
  if (actor.type === "api_token" || actor.type === "module") return true;
  return actor.type === "ai_agent" && Boolean(actor.api_token_id);
}

/**
 * O token que o admin liberou para enviar por esta conexão privada não responde
 * pelo modo de teste do canal, que existe para segurar a IA e as regras.
 *
 * ⚠️ Só `api_token`, NUNCA `atorDeIntegracao`: o turno da IA também carrega
 * `api_token_id` (o token efêmero do run). Liberar por ele soltaria o agente para
 * quem está fora da lista. Chamar DEPOIS de `assertIntegracaoPodeEnviar`, que já
 * recusou a conexão privada sem as duas chaves. Fora do privado a chave não
 * existe, e o modo de teste segue valendo para o token.
 */
export function integracaoLiberadaDoModoDeTeste(actor: AtorQualquer, conexaoPrivada: boolean): boolean {
  return conexaoPrivada && actor.type === "api_token";
}

export const ENVIO_DE_INTEGRACAO_FECHADO =
  "Esta conexão é privada e não aceita envio de integrações. O administrador libera em Conexões, Quem acessa esta conexão.";

/**
 * Recusa o envio da integração pela conexão privada que o admin não liberou.
 *
 * Enviar exige as DUAS chaves, ler e enviar. Quem já lê a conexão recebe o motivo
 * (403): a conversa não é segredo para ele. Quem não lê recebe o 404 de "não
 * existe". A consulta é à parte, e só para integração em conexão privada: o
 * caminho de saída de todo mundo não passa a depender da coluna nova. Erro de
 * leitura recusa (falha fechada).
 */
export async function assertIntegracaoPodeEnviar(
  supabase: SupabaseClient,
  ctx: HandlerCtx,
  canalId: string | null | undefined,
  conexaoPrivada: boolean,
): Promise<void> {
  if (!conexaoPrivada || !atorDeIntegracao(ctx.actor)) return;
  const { data, error } = await supabase
    .from("channel_sessions")
    .select("integracoes_leem, integracoes_enviam")
    .eq("id", canalId ?? "")
    .eq("organization_id", ctx.organization_id)
    .limit(1);
  const canal = error
    ? undefined
    : ((data ?? []) as Array<{ integracoes_leem?: boolean; integracoes_enviam?: boolean }>)[0];
  if (canal?.integracoes_leem !== true) {
    throw new ApiError(404, "not_found", undefined, ctx.requestId, "Conversa não encontrada.");
  }
  if (canal.integracoes_enviam !== true) {
    throw new ApiError(403, "forbidden", undefined, ctx.requestId, traduzir(ENVIO_DE_INTEGRACAO_FECHADO, ctx.idioma ?? "pt-BR"));
  }
}
