/** A porta das rotas de uma função de negócio: `null` = aberta; senão, a recusa pronta. */
import { fail } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { MODULO_DA_FUNCAO, negocioLigado, type FuncaoDeNegocio, type LinhaDeModulo } from "./modulos-de-negocio";

/** `null` = o banco não respondeu. Quem recusa não pode dizer "desligado" sem saber. */
export async function funcaoLigada(funcao: FuncaoDeNegocio, organizationId: string): Promise<boolean | null> {
  const { data, error } = await createAdminClient()
    .from("organization_modules")
    .select("modulo, estado")
    .eq("organization_id", organizationId)
    .in("modulo", [funcao, MODULO_DA_FUNCAO[funcao]]);
  if (error) {
    logger.warn("função de negócio: leitura recusada", { organization_id: organizationId, funcao, codigo: error.code });
    return null;
  }
  return negocioLigado((data ?? []) as LinhaDeModulo[]).includes(funcao);
}

export async function funcaoFechada(funcao: FuncaoDeNegocio, organizationId: string, requestId: string): Promise<Response | null> {
  const ligada = await funcaoLigada(funcao, organizationId);
  if (ligada) return null;
  return ligada === null
    ? fail("service_unavailable", "Não consegui conferir os módulos da empresa. Tente de novo.", 503, { requestId })
    : fail("modulo_desligado", "Esta função está desligada nesta empresa.", 403, { requestId });
}
