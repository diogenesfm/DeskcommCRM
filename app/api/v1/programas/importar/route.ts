/** POST /api/v1/programas/importar : grava os programas lidos da planilha, ou um digitado. Só gestor. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { gravarProgramas } from "@/lib/programas/banco";
import { importacaoSchema } from "@/lib/programas/esquema";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "programas" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("programas", auth.org.orgId, requestId);
  if (fechada) return fechada;
  const lido = importacaoSchema.safeParse(await req.json().catch(() => null));
  if (!lido.success) return fail("validation_failed", "Confira os programas: o nome é obrigatório e o site precisa ser um endereço da web.", 422, { requestId });
  try {
    const resultado = await gravarProgramas(createAdminClient(), auth.org.orgId, auth.user.id, lido.data.linhas);
    void audit({ action: "programas.importados", organizationId: auth.org.orgId, actorUserId: auth.user.id, resourceType: "programas", resourceId: auth.org.orgId, requestId, metadata: resultado });
    return ok(resultado, { requestId });
  } catch {
    return fail("internal_error", "Não consegui gravar os programas. Tente de novo: o que já entrou não repete.", 500, { requestId });
  }
}
