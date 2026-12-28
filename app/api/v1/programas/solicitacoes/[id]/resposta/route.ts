/** POST /api/v1/programas/solicitacoes/{id}/resposta : Conseguimos ou Não conseguimos. Só gestor. Nada vai ao cliente. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { portaDaAplicacao } from "@/lib/db";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { responderSolicitacao } from "@/lib/programas/banco";
import { respostaSchema } from "@/lib/programas/esquema";
import { hojeEmSaoPaulo } from "@/lib/renovacoes/lista";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "programas" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("programas", auth.org.orgId, requestId);
  if (fechada) return fechada;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("not_found", "Solicitação não encontrada.", 404, { requestId });
  const lido = respostaSchema.safeParse(await req.json().catch(() => null));
  if (!lido.success) return fail("validation_failed", "Confira a resposta: diga o programa que entrou na lista ou o motivo.", 422, { requestId });
  try {
    const r = await responderSolicitacao(createAdminClient(), portaDaAplicacao(), {
      org: auth.org.orgId, userId: auth.user.id, solicitacaoId: id, resposta: lido.data, hoje: hojeEmSaoPaulo(), requestId,
    });
    if (!r) return fail("state_conflict", "Esta solicitação já foi respondida.", 409, { requestId });
    void audit({
      action: "programas.solicitacao_respondida", organizationId: auth.org.orgId, actorUserId: auth.user.id, resourceType: "programa_solicitacoes", resourceId: id, requestId,
      metadata: { resultado: lido.data.resultado, ...r },
    });
    return ok(r, { requestId });
  } catch {
    return fail("internal_error", "Não consegui registrar a resposta.", 500, { requestId });
  }
}
