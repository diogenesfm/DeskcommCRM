/**
 * GET /api/v1/followup-de-anuncios/config — a configuração do follow-up (gestor e admin leem).
 * PUT /api/v1/followup-de-anuncios/config — grava a configuração (só admin).
 * Desenho: docs/specs/followup-de-anuncios.md, seção 1 (aba Configurar).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { configSchema, lerConfig } from "@/lib/followup-de-anuncios/config";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  try {
    const cfg = await lerConfig(createAdminClient(), auth.org.orgId);
    return ok({ ...cfg, pode_editar: auth.org.role === "admin" }, { requestId });
  } catch {
    return fail("internal_error", "Erro ao ler a configuração.", 500, { requestId });
  }
}

export async function PUT(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const parsed = configSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Confira a configuração.", 422, { requestId });
  const v = parsed.data;

  const admin = createAdminClient();
  let antes;
  try {
    antes = await lerConfig(admin, auth.org.orgId);
  } catch {
    return fail("internal_error", "Erro ao ler a configuração.", 500, { requestId });
  }
  const { error } = await admin.from("followup_de_anuncios_config").upsert(
    {
      organization_id: auth.org.orgId,
      ...v,
      texto_de_retomada: v.texto_de_retomada || null,
      tz: antes.tz,
      configurado_por: auth.user.id,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id" },
  );
  if (error) return fail("internal_error", "Não consegui salvar a configuração.", 500, { requestId });

  const alterados = (Object.keys(v) as (keyof typeof v)[]).filter((k) => JSON.stringify((antes as unknown as Record<string, unknown>)[k]) !== JSON.stringify(v[k]));
  void audit({
    action: "followup.config_updated",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    resourceType: "followup_de_anuncios_config",
    resourceId: auth.org.orgId,
    requestId,
    metadata: { campos: alterados },
  });
  return ok({ salvo: true }, { requestId });
}
