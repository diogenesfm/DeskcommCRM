/**
 * POST /api/v1/conversations/[id]/sair-do-grupo — "Sair do grupo" do menu do
 * botão direito (docs/specs/menu-do-botao-direito.md). Sai DE VERDADE do grupo no
 * WhatsApp (decisão do dono, 15/12/2026): o número deixa de ser participante. A
 * conversa e o histórico ficam no CRM. Gerente para cima; só canal cujo adapter
 * sabe sair de grupo (`leaveGroup`). Auditado.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { getAdapter } from "@/lib/channels";
import type { ChannelAdapter, ChannelProvider } from "@/lib/channels/types";
import { lerSessaoDoHistorico } from "@/lib/channels/historico/previa";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface ConversaDoGrupo {
  id: string;
  is_group: boolean | null;
  group_chat_id: string | null;
  channel_session_id: string | null;
  channel_sessions: { provider: string | null } | Array<{ provider: string | null }> | null;
}

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });

  const sessao = await createClient();
  const { data } = await sessao
    .from("conversations")
    .select("id, is_group, group_chat_id, channel_session_id, channel_sessions:channel_session_id (provider)")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  const conversa = data as ConversaDoGrupo | null;
  if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });

  const canal = Array.isArray(conversa.channel_sessions) ? conversa.channel_sessions[0] : conversa.channel_sessions;
  if (!conversa.is_group || !conversa.group_chat_id?.endsWith("@g.us") || !conversa.channel_session_id) {
    return fail("validation_failed", t("Esta conversa não é um grupo do WhatsApp."), 422, { requestId });
  }
  let adapter: ChannelAdapter | null = null;
  try {
    adapter = canal?.provider ? getAdapter(canal.provider as ChannelProvider) : null;
  } catch {
    adapter = null;
  }
  const sair = adapter?.leaveGroup?.bind(adapter);
  if (!sair) {
    return fail("validation_failed", t("Sair do grupo só funciona em números conectados por QR code."), 422, {
      requestId,
    });
  }

  const conexao = await lerSessaoDoHistorico(createAdminClient(), authz.org.orgId, conversa.channel_session_id);
  if (!conexao?.nomeNoCanal) {
    return fail("unavailable", t("O número deste grupo está indisponível agora."), 503, { requestId });
  }

  try {
    await sair({ sessionRef: conexao.nomeNoCanal, groupChatId: conversa.group_chat_id });
  } catch (err) {
    logger.error("[sair-do-grupo] o canal recusou", {
      conversation_id: id,
      organization_id: authz.org.orgId,
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("upstream_unavailable", t("O WhatsApp não confirmou a saída do grupo. Tente de novo."), 502, { requestId });
  }

  void audit({
    action: "conversation.left_group",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: { channel_session_id: conversa.channel_session_id },
  });
  return ok({ id, saiu: true }, { requestId });
}
