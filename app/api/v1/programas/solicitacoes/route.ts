/** GET /api/v1/programas/solicitacoes : o que os clientes pediram e ainda não há, e quem recebe. Só gestor. */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { lerResponsavel, lerSolicitacoes } from "@/lib/programas/banco";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "programas" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("programas", auth.org.orgId, requestId);
  if (fechada) return fechada;
  try {
    const admin = createAdminClient();
    const [solicitacoes, responsavel_id] = await Promise.all([lerSolicitacoes(admin, auth.org.orgId), lerResponsavel(admin, auth.org.orgId)]);
    return ok({ ...solicitacoes, responsavel_id }, { requestId });
  } catch {
    return fail("internal_error", "Erro ao ler as solicitações.", 500, { requestId });
  }
}
