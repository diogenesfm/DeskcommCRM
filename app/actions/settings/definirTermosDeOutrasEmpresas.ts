"use server";

/**
 * Grava a lista de termos de outras empresas (docs/specs/separacao-entre-empresas.md):
 * nomes que não podem aparecer nos textos desta empresa. Quem recusa o texto é o
 * gatilho da migration 9655; aqui só se guarda a lista.
 *
 * Papel `admin` porque a tela é Configurações › Organização. Service role pelo
 * mesmo motivo de `definirTagsDaEquipe`: a RLS de `organizations` só deixa o
 * administrador da plataforma escrever. A empresa vem da sessão, nunca do pedido.
 */
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { termoDeOutraEmpresa, termosSchema } from "@/lib/empresa/termos";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoDosTermos =
  | { ok: true; termos: string[] }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "nome_da_propria_empresa"
        | "erro_ao_gravar";
    };

export async function definirTermosDeOutrasEmpresas(input: { termos: string[] }): Promise<ResultadoDosTermos> {
  const entrada = termosSchema.safeParse(input?.termos);
  if (!entrada.success) return { ok: false, error: "validation_failed" };
  const termos = entrada.data;

  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(user, org)) return { ok: false, error: "forbidden_role" };
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };
  // Um pedaço do próprio nome na lista bloquearia todos os textos da empresa.
  if (termoDeOutraEmpresa(org.name, termos) !== null) return { ok: false, error: "nome_da_propria_empresa" };

  const admin = createAdminClient();
  const { data: atual, error: erroLeitura } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (erroLeitura) return { ok: false, error: "erro_ao_gravar" };

  const settings = ((atual as { settings?: unknown } | null)?.settings ?? {}) as Record<string, unknown>;
  const crm = (settings.crm ?? {}) as Record<string, unknown>;
  const { error } = await admin
    .from("organizations")
    .update({ settings: { ...settings, crm: { ...crm, termos_de_outras_empresas: termos } } })
    .eq("id", org.orgId);
  if (error) {
    logger.error("[termos-de-outras-empresas] gravação falhou", { organization_id: org.orgId, code: error.code });
    return { ok: false, error: "erro_ao_gravar" };
  }

  await audit({
    action: "settings.termos_de_outras_empresas_alterados",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { quantidade: termos.length },
  });

  revalidatePath("/app/settings/tenant");
  return { ok: true, termos };
}
