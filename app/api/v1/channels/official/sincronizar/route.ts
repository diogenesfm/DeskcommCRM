/**
 * POST /api/v1/channels/official/sincronizar — pede de novo à Meta os contatos e
 * o histórico do número em coexistência, só a parte que ela ainda não aceitou.
 *
 * A Meta aceita cada pedido uma vez, nas 24 horas depois da conexão. Quem não
 * tinha o endereço registrado é registrado aqui antes: sem isso o histórico iria
 * para outro lugar e não daria para pedir outra vez.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ARCHIVED_AT } from "@/lib/channels/archived";
import { CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";
import { partesAPedir, pedirSincronizacao } from "@/lib/channels/meta/sincronizacao";
import { lerEstadoDaSincronizacao } from "@/lib/channels/meta/sincronizacao-estado";
import { registrarWebhookDaSessao } from "@/lib/channels/meta/webhook-da-sessao";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { basePublicaDoWebhookMeta } from "@/lib/webhooks/url-publica";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channels_official" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const admin = createAdminClient();
  const { data } = await admin
    .from("channel_sessions")
    .select("id, meta_phone_number_id, meta_waba_id, meta_token_encrypted, webhook_path_token, metadata")
    .eq("organization_id", orgId)
    .eq("provider", CHANNEL_PROVIDER_META)
    .is(ARCHIVED_AT, null)
    .maybeSingle();
  const metadata = data?.metadata as Record<string, unknown> | null | undefined;
  if (
    !data?.meta_phone_number_id ||
    !data.meta_waba_id ||
    !data.meta_token_encrypted ||
    !data.webhook_path_token ||
    metadata?.meta_coexistencia !== true
  ) {
    return fail("invalid_request", "no_coexistence_channel", 422, { requestId });
  }

  const partes = partesAPedir(lerEstadoDaSincronizacao(metadata));
  if (partes.length === 0) return ok({ pedido: [], erros: {} }, { requestId });

  const token = await decryptWebhookSecret(admin, data.meta_token_encrypted);
  if (!token) return fail("internal_error", "token_unavailable", 500, { requestId });

  const endereco = await registrarWebhookDaSessao({
    admin,
    channelSessionId: data.id,
    phoneNumberId: data.meta_phone_number_id,
    wabaId: data.meta_waba_id,
    tokenCifrado: data.meta_token_encrypted,
    webhookPathToken: data.webhook_path_token,
    base: basePublicaDoWebhookMeta(req),
    requestId,
  });
  const erros = await pedirSincronizacao({
    organizationId: orgId,
    channelSessionId: data.id,
    phoneNumberId: data.meta_phone_number_id,
    token,
    partes,
    enderecoRegistrado: endereco.registrado,
    conexaoNova: false,
  });
  // 200 mesmo com recusa: a tentativa foi feita, e a tela mostra o motivo.
  return ok({ pedido: partes, erros }, { requestId });
}
