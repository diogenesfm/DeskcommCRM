/**
 * GET /api/v1/integrations/elemental-clinic/funcoes : o que esta empresa deixou
 * ligado para o Elemental Clinic (docs/specs/modulos-por-negocio.md). Só token.
 *
 * Os fornecedores são lidos pela busca comum de contatos, que serve a qualquer
 * integração e não pode ser fechada: quem lê pergunta aqui antes.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { funcaoLigada } from "@/lib/instalacao/funcao-fechada";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, { requestId, resource: "contacts", role: "agent", scope: "mcp:read" });
  if (!authz.ok) return authz.response;
  if (!(authz.via === "token" && authz.actor.type === "api_token")) {
    return fail("forbidden", "Esta rota é só para a integração.", 403, { requestId });
  }
  const teto = await tetoDeEscritaDoToken(authz, "elemental_funcoes", requestId);
  if (teto) return teto;
  const fornecedores = await funcaoLigada("fornecedores_da_clinica", authz.organizationId);
  if (fornecedores === null) {
    return fail("service_unavailable", "Não consegui conferir os módulos da empresa. Tente de novo.", 503, { requestId });
  }
  return ok({ fornecedores }, { requestId });
}
