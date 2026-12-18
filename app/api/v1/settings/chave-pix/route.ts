/**
 * GET   /api/v1/settings/chave-pix — a chave Pix da empresa (atendente+, para enviar).
 * PATCH /api/v1/settings/chave-pix — grava ou remove (`{ "chave_pix": null }`).
 *
 * Só ADMINISTRADOR grava, e a auditoria guarda a chave anterior e a nova: trocar a
 * chave muda para onde vai o dinheiro do cliente.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { chavePixEntradaSchema, lerChavePix } from "@/lib/messaging/chave-pix";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ chave_pix: chavePixEntradaSchema.nullable() }).strict();

async function lerSettings(orgId: string) {
  const { data, error } = await createAdminClient().from("organizations").select("settings").eq("id", orgId).maybeSingle();
  if (error) return { error };
  return { settings: ((data as { settings?: Record<string, unknown> } | null)?.settings ?? {}) as Record<string, unknown> };
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "pix_key" });
  if (!authz.ok) return authz.response;
  const lido = await lerSettings(authz.org.orgId);
  if ("error" in lido) return fail("internal_error", lido.error?.message ?? "", 500, { requestId });
  return ok({ chave_pix: lerChavePix(lido.settings) }, { requestId });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "pix_key" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Confira a chave Pix: ela não é válida para o tipo escolhido."), 422, { requestId });
  }
  // Leitura que falhou PARA a gravação: tratá-la como `{}` apagaria as outras opções.
  const lido = await lerSettings(authz.org.orgId);
  if ("error" in lido) return fail("internal_error", lido.error?.message ?? "", 500, { requestId });
  const nova = parsed.data.chave_pix;
  const { error } = await createAdminClient()
    .from("organizations")
    .update({ settings: { ...lido.settings, chave_pix: nova } })
    .eq("id", authz.org.orgId);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  await audit({
    action: "settings.pix_key_updated",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: { anterior: lerChavePix(lido.settings), nova },
  });
  return ok({ chave_pix: nova }, { requestId });
}
