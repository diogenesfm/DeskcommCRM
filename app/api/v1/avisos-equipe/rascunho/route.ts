/**
 * POST /api/v1/avisos-equipe/rascunho — "Gerar com o Claude" no Novo aviso.
 *
 * Devolve só o TEXTO do aviso para o dono revisar; nada é agendado aqui. Os
 * destinatários marcados entram com nome, função e empresa, lidos do cadastro
 * da própria organização (nunca do corpo do pedido).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { ok, fail } from "@/lib/api/wrappers";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { createAdminClient } from "@/lib/supabase/admin";
import { gerarRascunhoDoAviso, pedidoDeRascunhoSchema, type DestinatarioDoRascunho } from "@/lib/avisos-equipe/rascunho-com-claude";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "avisos_equipe" });
  if (!auth.ok) return auth.response;

  const parsed = pedidoDeRascunhoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Escreva em poucas palavras o que o aviso precisa dizer.", 422, { requestId });
  }
  const v = parsed.data;

  let destinatarios: DestinatarioDoRascunho[] = [];
  if (v.membros.length) {
    const { data, error } = await createAdminClient()
      .from("equipe_avisos")
      .select("nome, funcao, empresa")
      .eq("organization_id", auth.org.orgId)
      .is("arquivado_em", null)
      .in("id", v.membros);
    if (error) return fail("internal_error", "Erro ao ler a equipe.", 500, { requestId });
    destinatarios = (data ?? []) as DestinatarioDoRascunho[];
  }

  try {
    const texto = await gerarRascunhoDoAviso({
      pedido: v.pedido,
      tom: v.tom,
      destinatarios,
      pool: getSkillsPool(),
      cfg: llmEdgeConfigFromEnv(env),
      tenantId: auth.org.orgId,
    });
    if (!texto) return fail("unprocessable", "O Claude não devolveu um texto. Tente reformular o pedido.", 422, { requestId });
    return ok({ texto }, { requestId });
  } catch (err) {
    logger.error("[avisos-equipe] rascunho falhou", { requestId, erro: err instanceof Error ? err.message : String(err) });
    return fail(
      "ai_unavailable",
      "Não consegui falar com o Claude agora. Confira a chave da Anthropic em IA › Provedores e o orçamento de IA.",
      502,
      { requestId },
    );
  }
}
