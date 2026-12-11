/**
 * /api/v1/channel-sessions/[id]/groups/todos — os grupos do número entram todos na Inbox.
 *
 *  - GET: o número está com grupos automáticos?
 *  - POST: liga todos os grupos que o número tem hoje e passa a ligar sozinho os
 *    novos (`lib/grupos/ligar-todos.ts`).
 *  - DELETE: para de ligar os novos (os já ligados continuam).
 *
 * Gerente ou administrador; a organização vem da sessão.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { definirGruposAutomaticos, gruposAutomaticos, ligarTodosOsGrupos } from "@/lib/grupos/ligar-todos";
import { criarDepsDeGrupos, GrupoError } from "@/lib/grupos/servico";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();
const STATUS: Record<GrupoError["code"], number> = {
  sessao_nao_encontrada: 404,
  canal_sem_grupos: 409,
  filtro_nao_confirmado: 502,
  grupo_desligado: 409,
};

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "channel_session_groups" });
  if (!authz.ok) return authz.response;
  const id = idSchema.safeParse((await ctx.params).id);
  if (!id.success) return fail("validation_error", "dados inválidos", 400, { requestId });
  const automaticos = await gruposAutomaticos(createAdminClient(), authz.org.orgId, id.data);
  return ok({ grupos_automaticos: automaticos }, { requestId });
}

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "channel_session_groups" });
  if (!authz.ok) return authz.response;
  const id = idSchema.safeParse((await ctx.params).id);
  if (!id.success) return fail("validation_error", "dados inválidos", 400, { requestId });
  const admin = createAdminClient();
  try {
    const r = await ligarTodosOsGrupos(criarDepsDeGrupos(admin), admin, {
      organizationId: authz.org.orgId,
      channelSessionId: id.data,
      actorUserId: authz.user.id,
      requestId,
    });
    return ok({ ...r, grupos_automaticos: true }, { requestId });
  } catch (err) {
    if (err instanceof GrupoError) return fail(err.code, err.code, STATUS[err.code], { requestId });
    logger.warn("grupos: ligar todos falhou no transporte", {
      requestId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return fail(
      "channel_unavailable",
      "O WhatsApp deste número não respondeu. Confira se ele está conectado e tente de novo.",
      502,
      { requestId },
    );
  }
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "channel_session_groups" });
  if (!authz.ok) return authz.response;
  const id = idSchema.safeParse((await ctx.params).id);
  if (!id.success) return fail("validation_error", "dados inválidos", 400, { requestId });
  const sessaoId = id.data;
  await definirGruposAutomaticos(createAdminClient(), authz.org.orgId, id.data, false);
  void audit({
    action: "channel.groups_enabled_all",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "channel_session",
    resourceId: sessaoId,
    requestId,
    metadata: { grupos_automaticos: false },
  });
  return ok({ grupos_automaticos: false }, { requestId });
}
