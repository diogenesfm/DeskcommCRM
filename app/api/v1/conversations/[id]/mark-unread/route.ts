/**
 * POST /api/v1/conversations/[id]/mark-unread — "Marcar como não lida" (9519).
 *
 * No CRM, a conversa volta a contar como não lida (`unread_count_for_assignee`
 * passa a 1 quando estava zerado). No celular, o chat ganha a bolinha de não
 * lido (falha macia: o estado do CRM já mudou). A RLS decide se o atendente
 * enxerga a conversa.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { marcarNoCelular } from "@/lib/channels/sincronizar/conversa";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "conversations" });
  if (!auth.ok) return auth.response;
  const t = (texto: string) => traduzir(texto, auth.user.idioma);
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  const orgId = auth.org.orgId;
  const db = await createClient();
  const { data: conversa } = await db
    .from("conversations")
    .select("id, contact_id, is_group, group_chat_id, channel_session_id, unread_count_for_assignee")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });
  if ((conversa.unread_count_for_assignee ?? 0) === 0) {
    const { error } = await db
      .from("conversations")
      .update({ unread_count_for_assignee: 1 })
      .eq("id", id)
      .eq("organization_id", orgId);
    if (error) return fail("internal_error", t("Não foi possível marcar como não lida."), 500, { requestId });
  }
  const noCelular = await marcarNoCelular(createAdminClient(), { orgId, conversa, lida: false });
  await audit({
    action: "conversation.marcada_nao_lida",
    actorUserId: auth.user.id,
    organizationId: orgId,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: { no_celular: noCelular },
  });
  return ok({ no_celular: noCelular }, { requestId });
}
