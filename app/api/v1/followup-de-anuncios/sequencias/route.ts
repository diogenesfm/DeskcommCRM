/**
 * POST /api/v1/followup-de-anuncios/sequencias { conversation_id } — prepara as
 * mensagens do follow-up de uma conversa (docs/specs/followup-com-sequencia.md).
 * Não envia nada: cada mensagem aparece na lista no dia certo.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { env } from "@/lib/env";
import { lerConfig } from "@/lib/followup-de-anuncios/config";
import { FRASE_DA_RECUSA, prepararSequencia } from "@/lib/followup-de-anuncios/sequencia-banco";
import { podeAgirNaConversa } from "@/lib/followup-de-anuncios/visibilidade";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const corpo = z.object({ conversation_id: z.uuid() }).safeParse(await req.json().catch(() => null));
  if (!corpo.success) return fail("validation_failed", "Conversa inválida.", 422, { requestId });
  const { conversation_id } = corpo.data;
  const org = auth.org.orgId;

  try {
    if (!(await podeAgirNaConversa(await createClient(), { org, userId: auth.user.id, requestId }, conversation_id))) {
      return fail("not_found", FRASE_DA_RECUSA.nao_encontrada, 404, { requestId });
    }
    const admin = createAdminClient();
    const r = await prepararSequencia(admin, await lerConfig(admin, org), {
      conversationId: conversation_id,
      userId: auth.user.id,
      deps: () => ({ pool: getSkillsPool(), llm: llmEdgeConfigFromEnv(env) }),
    });
    if (!r.ok) return fail("unprocessable", FRASE_DA_RECUSA[r.motivo], 422, { requestId, details: { motivo: r.motivo } });
    void audit({
      action: "followup.sequencia_preparada",
      organizationId: org,
      actorUserId: auth.user.id,
      resourceType: "followup_sequencias",
      resourceId: r.id,
      requestId,
      metadata: { conversation_id, mensagens: r.mensagens.length },
    });
    return ok({ id: r.id, mensagens: r.mensagens }, { requestId, status: 201 });
  } catch (err) {
    if (err instanceof ApiError) return fail(err.code, err.message, err.status, { requestId });
    logger.error("[followup] preparo falhou", { requestId, erro: err instanceof Error ? err.message : String(err) });
    return fail("internal_error", "Não consegui preparar agora. Confira a IA em IA › Provedores e tente de novo.", 502, { requestId });
  }
}
