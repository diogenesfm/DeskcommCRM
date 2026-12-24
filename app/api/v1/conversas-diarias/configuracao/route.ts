import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH /api/v1/conversas-diarias/configuracao — liga a métrica e escolhe hora,
 * etapas e o número de cada coluna (admin). Mora em
 * `organizations.settings.conversas_diarias`: lê o `settings` inteiro e regrava
 * só este bloco, como `operacao/configuracao`.
 */
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { configuracaoSchema, lerConfiguracao } from "@/lib/conversas-diarias/regras";
import { autorizar, falhou, lerCorpo } from "@/lib/conversas-diarias/rota";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const a = await autorizar("admin");
  if (!a.ok) return a.resposta;
  const corpo = await lerCorpo(req, configuracaoSchema, a);
  if (!corpo.ok) return corpo.resposta;

  const admin = createAdminClient();
  const { data, error } = await admin.from("organizations").select("settings").eq("id", a.orgId).maybeSingle();
  if (error || !data) return falhou(a, "configuracao", new Error(error?.message ?? "organização ausente"));
  const settings = ((data as { settings: Record<string, unknown> | null }).settings ?? {}) as Record<string, unknown>;
  const antes = lerConfiguracao(settings);
  const depois = { ...antes, ...corpo.dados };
  const { error: erroAoGravar } = await admin
    .from("organizations")
    .update({ settings: { ...settings, conversas_diarias: depois } })
    .eq("id", a.orgId);
  if (erroAoGravar) return falhou(a, "configuracao", new Error(erroAoGravar.message));
  void audit({
    action: "settings.conversas_diarias_updated",
    organizationId: a.orgId,
    actorUserId: a.userId,
    resourceType: "organization",
    resourceId: a.orgId,
    requestId: a.requestId,
    metadata: { antes, depois },
  });
  return ok(depois, { requestId: a.requestId });
}
