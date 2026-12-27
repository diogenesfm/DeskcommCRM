/**
 * GET /api/v1/followup-de-anuncios?canal=&responsavel= — quem precisa de
 * retorno, em grupos (docs/specs/followup-de-anuncios.md, seção 1).
 *
 * Gestor e admin veem todos e filtram por pessoa; o atendente vê só os dele.
 * Para todos, só entram as conversas que a pessoa já pode abrir no atendimento. A organização vem da sessão; a leitura usa o client
 * service-role e filtra `organization_id` em toda consulta (`carregar.ts`).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { roleAtLeast } from "@/lib/auth/types";
import { carregarLista } from "@/lib/followup-de-anuncios/carregar";
import { lerConfig } from "@/lib/followup-de-anuncios/config";
import { lerConsulta } from "@/lib/followup-de-anuncios/consulta";
import { chaveDoUsuario } from "@/lib/followup-de-anuncios/sequencia";
import { conversasVisiveis } from "@/lib/followup-de-anuncios/visibilidade";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const consulta = lerConsulta(req.url);
  if (!consulta.success) return fail("validation_failed", "Filtro inválido.", 422, { requestId });
  try {
    const admin = createAdminClient();
    const cfg = await lerConfig(admin, auth.org.orgId);
    const sessao = await createClient();
    const gestor = roleAtLeast(auth.org.role, "manager");
    const lista = await carregarLista(admin, cfg, consulta.data.canal, new Date(), {
      responsavel: gestor ? consulta.data.responsavel : chaveDoUsuario(auth.user.id),
      visiveis: (ids) => conversasVisiveis(sessao, auth.org.orgId, ids),
    });
    return ok(gestor ? lista : { ...lista, por_pessoa: [] }, { requestId });
  } catch (err) {
    logger.error("[followup] lista falhou", { requestId, erro: err instanceof Error ? err.message : String(err) });
    return fail("internal_error", "Não foi possível montar a lista agora.", 500, { requestId });
  }
}
