/**
 * POST /api/v1/conversations/[id]/mark-unread — a conversa volta a contar como não lida.
 *
 * Disparado pelo "Marcar como não lida" da Inbox (conversa aberta). No CRM,
 * `unread_count_for_assignee` passa a 1 quando estava zerado (o handler, o mesmo
 * do lote). No celular, o chat ganha a bolinha de não lido (9629) — falha macia:
 * o estado do CRM já mudou, e `meta.no_celular` diz se o aparelho acompanhou.
 * A RLS decide se o atendente enxerga a conversa.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { marcarNoCelular } from "@/lib/channels/sincronizar/conversa";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { markConversationUnreadHandler } from "../../_handler";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function POST(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  if (!z.uuid().safeParse(id).success) {
    return fail("validation_failed", traduzir("Dados inválidos.", authz.user.idioma), 422, { requestId });
  }
  const orgId = authz.org.orgId;
  const supabase = await createClient();

  try {
    const conv = await markConversationUnreadHandler(
      supabase,
      {
        organization_id: orgId,
        actor: { type: "user", id: authz.user.id },
        requestId,
        idioma: authz.user.idioma,
      },
      id,
    );

    const { data: alvo } = await supabase
      .from("conversations")
      .select("id, contact_id, is_group, group_chat_id, channel_session_id")
      .eq("id", id)
      .eq("organization_id", orgId)
      .maybeSingle();
    const noCelular = alvo
      ? await marcarNoCelular(createAdminClient(), { orgId, conversa: alvo, lida: false })
      : false;

    await audit({
      action: "conversation.marcada_nao_lida",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "conversation",
      resourceId: id,
      requestId,
      metadata: { no_celular: noCelular },
    });
    return ok(conv, { requestId, meta: { no_celular: noCelular } });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, { requestId });
    }
    throw err;
  }
}
