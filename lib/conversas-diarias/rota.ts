/** O começo comum das rotas de `/api/v1/conversas-diarias`: papel, corpo e erro. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import type { z } from "zod";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { Role } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";

export async function autorizar(papel: Role) {
  const requestId = randomUUID();
  const authz = await requireRole(papel, { requestId, resource: "conversas_diarias" });
  if (!authz.ok) return { ok: false as const, resposta: authz.response };
  return {
    ok: true as const,
    requestId,
    orgId: authz.org.orgId,
    userId: authz.user.id,
    t: (texto: string) => traduzir(texto, authz.user.idioma),
  };
}

type Autorizado = Extract<Awaited<ReturnType<typeof autorizar>>, { ok: true }>;

export async function lerCorpo<T extends z.ZodTypeAny>(
  req: NextRequest,
  schema: T,
  a: Autorizado,
): Promise<{ ok: true; dados: z.infer<T> } | { ok: false; resposta: Response }> {
  const corpo: unknown = await req.json().catch(() => undefined);
  const lido = schema.safeParse(corpo);
  if (lido.success) return { ok: true, dados: lido.data };
  return { ok: false, resposta: fail("validation_failed", a.t("Payload inválido."), 422, { requestId: a.requestId }) };
}

export function falhou(a: Autorizado, onde: string, err: unknown): Response {
  logger.error(`conversas-diarias/${onde}: falhou`, {
    organization_id: a.orgId,
    request_id: a.requestId,
    causa: err instanceof Error ? err.message : String(err),
  });
  return fail("internal_error", a.t("Não deu para concluir agora. Tente de novo."), 500, { requestId: a.requestId });
}
