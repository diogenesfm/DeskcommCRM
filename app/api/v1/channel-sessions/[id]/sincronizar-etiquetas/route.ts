/**
 * POST /api/v1/channel-sessions/[id]/sincronizar-etiquetas — "Sincronizar todas"
 * da tela de Conexões (9519): as etiquetas do WhatsApp Business de todas as
 * conversas do número. Só admin, como a importação do histórico.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { sincronizarEtiquetasDaConexao } from "@/lib/channels/sincronizar/conversa";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: true });
  if (!auth.ok) return auth.response;
  const t = (texto: string) => traduzir(texto, auth.user.idioma);
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  const orgId = auth.org.orgId;
  const r = await sincronizarEtiquetasDaConexao(createAdminClient(), { orgId, channelSessionId: id });
  if (!r.ok) {
    if (r.motivo === "canal_sem_suporte") {
      return fail("unsupported_channel", t("Só o WhatsApp conectado por QR code tem etiquetas para sincronizar."), 409, { requestId });
    }
    if (r.motivo === "canal_indisponivel") return fail("channel_unavailable", t("WhatsApp indisponível no momento."), 503, { requestId });
    return fail("channel_error", t("O WhatsApp não devolveu as etiquetas agora. Tente de novo em instantes."), 502, { requestId });
  }
  await audit({
    action: "channel.etiquetas_sincronizadas",
    actorUserId: auth.user.id,
    organizationId: orgId,
    resourceType: "channel_session",
    resourceId: id,
    requestId,
    metadata: { ...r.resumo },
  });
  return ok(r.resumo, { requestId });
}
