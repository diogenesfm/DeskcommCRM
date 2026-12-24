/**
 * POST /api/v1/conversations/[id]/categoria — muda a CATEGORIA do contato da
 * conversa (docs/specs/categorias-de-contato.md). Corpo: `{ "categoria": "spam" }`.
 *
 * Categorias: cliente (padrão), spam, equipe (equipe e parceiros) e fornecedor.
 * Qualquer atendente que vê a conversa marca (decisão do dono, 14/12/2026): é
 * triagem do dia a dia. A conversa troca de aba sozinha porque o gatilho da
 * migration 9631 copia a categoria para todas as conversas do contato.
 *
 * Leitura pela SESSÃO (a RLS decide se a pessoa vê a conversa); escrita pelo
 * admin, sempre com o filtro de organização. Toda troca vai para a auditoria.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { CATEGORIAS } from "@/lib/contacts/categorias";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ categoria: z.enum(CATEGORIAS) }).strict();

type ConversaComContato = {
  id: string;
  contact_id: string;
  is_group: boolean | null;
  contacts: { contact_type: string | null } | null;
};

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;

  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) return fail("validation_failed", t("Categoria inválida."), 422, { requestId });
  const categoria = corpo.data.categoria;

  const sessao = await createClient();
  const { data } = await sessao
    .from("conversations")
    .select("id, contact_id, is_group, contacts:contact_id (contact_type)")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  const conversa = data as ConversaComContato | null;
  if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });
  // O menu da conversa já não oferece categoria em grupo; a seleção em lote
  // alcança grupos, e a recusa tem de morar aqui.
  if (conversa.is_group) {
    return fail("state_conflict", t("Grupo não tem categoria de contato."), 409, { requestId });
  }

  const anterior = conversa.contacts?.contact_type ?? "cliente";
  if (anterior === categoria) {
    return ok({ contact_id: conversa.contact_id, categoria }, { requestId });
  }

  const { error } = await createAdminClient()
    .from("contacts")
    .update({ contact_type: categoria })
    .eq("id", conversa.contact_id)
    .eq("organization_id", authz.org.orgId);
  if (error) return fail("internal_error", t("Não consegui salvar a categoria."), 500, { requestId });

  void audit({
    action: "contact.category_changed",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "contact",
    resourceId: conversa.contact_id,
    requestId,
    metadata: { old_contact_type: anterior, new_contact_type: categoria, conversation_id: id },
  });
  return ok({ contact_id: conversa.contact_id, categoria }, { requestId });
}
