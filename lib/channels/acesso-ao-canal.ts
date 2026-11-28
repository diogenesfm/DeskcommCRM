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
      "Você não tem permissão para responder por esta conexão. Peça ao administrador.",
    );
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
