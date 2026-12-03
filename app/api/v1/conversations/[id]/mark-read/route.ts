import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/mark-read — zera unread_count_for_assignee.
 *
 * Disparado pelo inbox após 1,5s com a conversa em foco (EPIC-03 S-03.10).
 * RLS garante que só conversas visíveis ao ator são atualizadas.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { marcarNoCelular } from "@/lib/channels/sincronizar/conversa";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { markConversationReadHandler } from "../../_handler";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function POST(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  const supabase = await createClient();

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;

  // Lida no CRM = lida no celular (9519), mas só quando havia não lida: o inbox
  // chama esta rota toda vez que a conversa fica em foco, e o visto não precisa
  // ser reenviado a cada abertura.
  const { data: antes } = await supabase
    .from("conversations")
    .select("id, contact_id, is_group, group_chat_id, channel_session_id, unread_count_for_assignee")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();

  try {
    const conv = await markConversationReadHandler(
      supabase,
      {
        organization_id: authz.org.orgId,
        actor: { type: "user", id: authz.user.id },
        requestId,
        idioma: authz.user.idioma,
      },
      id,
    );
    if (antes && (antes.unread_count_for_assignee ?? 0) > 0) {
      await marcarNoCelular(createAdminClient(), { orgId: authz.org.orgId, conversa: antes, lida: true });
    }
    return ok(conv, { requestId });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, { requestId });
    }
    throw err;
  }
}
