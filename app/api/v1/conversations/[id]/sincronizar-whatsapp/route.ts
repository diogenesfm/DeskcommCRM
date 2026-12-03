/**
 * POST /api/v1/conversations/[id]/sincronizar-whatsapp — o botão "Sincronizar"
 * da conversa (migration 9519): etiquetas do WhatsApp Business e mensagens
 * antigas deste chat. A regra mora em `lib/channels/sincronizar/conversa.ts`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { sincronizarConversaComWhatsapp } from "@/lib/channels/sincronizar/conversa";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Tempo que a rota anda rodadas antes de responder; o resto fica para o cron. */
const PRAZO_NA_ROTA_MS = 20_000;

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

  // A conversa pelo cliente da sessão: a RLS decide se o atendente a enxerga.
  const db = await createClient();
  const { data: conversa } = await db
    .from("conversations")
    .select("id, contact_id, is_group, group_chat_id, channel_session_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });

  const r = await sincronizarConversaComWhatsapp(createAdminClient(), {
    orgId,
    userId: auth.user.id,
    conversa,
    prazoMs: PRAZO_NA_ROTA_MS,
  });
  if (!r.ok) {
    if (r.motivo === "canal_sem_suporte") {
      return fail("unsupported_channel", t("Só conversas do WhatsApp conectado por QR code podem ser sincronizadas."), 409, { requestId });
    }
    if (r.motivo === "canal_indisponivel") return fail("channel_unavailable", t("WhatsApp indisponível no momento."), 503, { requestId });
    if (r.motivo === "sem_endereco") return fail("recipient_unavailable", t("Contato sem WhatsApp válido."), 409, { requestId });
    return fail("internal_error", t("Não foi possível iniciar a sincronização."), 500, { requestId });
  }
  await audit({
    action: "conversation.whatsapp_sincronizada",
    actorUserId: auth.user.id,
    organizationId: orgId,
    resourceType: "conversation",
    resourceId: conversa.id,
    requestId,
    metadata: {
      etiquetas: r.etiquetas,
      mensagens: r.mensagens.status,
      gravadas: "gravadas" in r.mensagens ? r.mensagens.gravadas : 0,
    },
  });
  return ok({ etiquetas: r.etiquetas, mensagens: r.mensagens }, { requestId });
}
