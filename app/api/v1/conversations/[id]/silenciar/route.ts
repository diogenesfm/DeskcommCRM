/**
 * POST /api/v1/conversations/[id]/silenciar — silencia as notificações desta
 * conversa SÓ para quem pede (docs/specs/menu-do-botao-direito.md).
 * Corpo: `{ "duracao": "8h" | "1semana" | "sempre" | null }`; `null` reativa.
 * Não muda contadores nem o celular: só som, aviso e push desta pessoa.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { DURACOES_DO_SILENCIO, silenciadaAte } from "@/lib/inbox/conversa-do-usuario";
import { gravarConversaDoUsuario } from "@/lib/inbox/gravar-conversa-do-usuario";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ duracao: z.enum(DURACOES_DO_SILENCIO).nullable() }).strict();

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;

  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) return fail("validation_failed", t("Dados inválidos."), 422, { requestId });

  const sessao = await createClient();
  const { data: visivel } = await sessao
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!visivel) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });

  const ate = silenciadaAte(corpo.data.duracao);
  const gravou = await gravarConversaDoUsuario(
    createAdminClient(),
    { organizationId: authz.org.orgId, conversationId: id, userId: authz.user.id },
    { silenciada_ate: ate },
  );
  if (!gravou.ok) return fail("internal_error", t("Não consegui silenciar a conversa."), 500, { requestId });

  void audit({
    action: ate ? "conversation.muted" : "conversation.unmuted",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: { duracao: corpo.data.duracao },
  });
  return ok({ id, silenciada_ate: ate }, { requestId });
}
