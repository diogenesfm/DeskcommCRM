import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { horarioComercialSchema, lerHorarioComercial } from "@/lib/horario-comercial/horario";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET/PATCH /api/v1/settings/atendimento/horario — o horário comercial e a meta
 * de resposta (`organizations.settings.horario_comercial`).
 *
 * Ler é `manager`+ (a tela é dele); gravar é `admin`, como as outras opções da
 * empresa em Configurações › Atendimento. A gravação troca só esta chave de
 * `settings` e entra no Audit Log.
 */

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "settings" });
  if (!authz.ok) return authz.response;

  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  return ok({ horario: lerHorarioComercial(data?.settings) }, { requestId });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "settings", allowPlatformAdmin: true });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const parsed = horarioComercialSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Horário inválido: confira os dias, as horas, os períodos fechados e a meta."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (error || !data) return fail("internal_error", t("Não consegui salvar agora."), 500, { requestId });

  const atuais = (data.settings ?? {}) as Record<string, unknown>;
  const { error: erroAoGravar } = await admin
    .from("organizations")
    .update({ settings: { ...atuais, horario_comercial: parsed.data } })
    .eq("id", authz.org.orgId);
  if (erroAoGravar) return fail("internal_error", t("Não consegui salvar agora."), 500, { requestId });

  await audit({
    action: "settings.horario_comercial_alterado",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: { antes: lerHorarioComercial(atuais), depois: parsed.data },
  });

  return ok({ horario: parsed.data }, { requestId });
}
