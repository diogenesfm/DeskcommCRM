/**
 * GET / PATCH /api/v1/settings/cores-das-categorias
 *
 * As cores das categorias de contato (docs/specs/categorias-de-contato.md):
 * spam, equipe e parceiros, fornecedor. Moram em
 * `organizations.settings.crm.cores_das_categorias`; a leitura tolerante é
 * `coresDaOrganizacao` (`lib/contacts/categorias.ts`), que completa o que
 * faltar com o padrão.
 *
 * Todo atendente LÊ (a etiqueta aparece para todos); só o administrador da
 * empresa GRAVA (decisão do desenho: é configuração da empresa).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { coresDaOrganizacao, ehCorValida } from "@/lib/contacts/categorias";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const cor = z.string().refine(ehCorValida, "cor_invalida").transform((c) => c.toUpperCase());

const coresSchema = z.object({ spam: cor, equipe: cor, fornecedor: cor }).strict();

async function lerSettings(orgId: string) {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();
  if (error) return { error };
  return { settings: ((data as { settings?: Record<string, unknown> } | null)?.settings ?? {}) as Record<string, unknown> };
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "category_colors" });
  if (!authz.ok) return authz.response;
  const lido = await lerSettings(authz.org.orgId);
  if ("error" in lido) return fail("internal_error", lido.error?.message ?? "", 500, { requestId });
  return ok(coresDaOrganizacao(lido.settings), { requestId });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "category_colors" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const parsed = coresSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Cor inválida: use o formato #RRGGBB."), 422, { requestId });
  }
  const lido = await lerSettings(authz.org.orgId);
  if ("error" in lido) return fail("internal_error", lido.error?.message ?? "", 500, { requestId });
  const crm = (typeof lido.settings.crm === "object" && lido.settings.crm !== null ? lido.settings.crm : {}) as Record<
    string,
    unknown
  >;

  // Cliente admin: a RLS de `organizations` só deixa platform admin escrever.
  const { error } = await createAdminClient()
    .from("organizations")
    .update({ settings: { ...lido.settings, crm: { ...crm, cores_das_categorias: parsed.data } } })
    .eq("id", authz.org.orgId);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  void audit({
    action: "settings.category_colors_updated",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: parsed.data,
  });

  return ok(parsed.data, { requestId });
}
