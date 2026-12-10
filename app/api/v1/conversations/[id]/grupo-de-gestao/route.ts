/**
 * POST /api/v1/conversations/[id]/grupo-de-gestao — marca (ou desmarca) a conversa
 * de GRUPO como "Grupo de gestão". Corpo: `{ "gestao": true | false }`.
 *
 * Grupo de gestão é o grupo do time: aparece na categoria própria da Inbox, nasce
 * fixado e pode ser lido e escrito pelo MCP (`crm_list_management_groups`,
 * `crm_read_management_group`, `crm_send_management_group_message`). Só grupo;
 * gerente para cima, porque abre a conversa para integrações.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ gestao: z.boolean() }).strict();

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;

  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) return fail("validation_failed", t("Dados inválidos."), 422, { requestId });

  const sessao = await createClient();
  const { data: conversa } = await sessao
    .from("conversations")
    .select("id, is_group, fixada_em")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });
  const linha = conversa as { id: string; is_group: boolean | null; fixada_em: string | null };
  if (!linha.is_group) {
    return fail("validation_failed", t("Só conversas de grupo podem ser grupo de gestão."), 422, { requestId });
  }

  const mudanca: Record<string, unknown> = { grupo_de_gestao: corpo.data.gestao };
  // Marcar já fixa no topo; desmarcar não solta (a pessoa pode querer o grupo fixado).
  if (corpo.data.gestao && !linha.fixada_em) mudanca.fixada_em = new Date().toISOString();
  const { error } = await createAdminClient()
    .from("conversations")
    .update(mudanca)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId);
  if (error) return fail("internal_error", t("Não consegui salvar."), 500, { requestId });

  void audit({
    action: "channel.group_management_set",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: { gestao: corpo.data.gestao },
  });
  return ok({ id, grupo_de_gestao: corpo.data.gestao }, { requestId });
}
