/**
 * POST /api/v1/conversations/[id]/bloqueio — bloqueia ou desbloqueia o número do
 * contato, só no CRM (docs/specs/acoes-da-mensagem.md). Corpo: `{ "bloqueado": true }`.
 *
 * Qualquer atendente que vê a conversa bloqueia e desfaz o bloqueio MANUAL. Quem
 * pediu para não receber (PARAR) só volta pelo administrador, na ficha do contato
 * (`contacts/[id]/unblock`). A ida para o Spam e a volta da categoria são do
 * gatilho da migration 9650.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { podeVerPessoal, type ContatoDaMarcaPessoal } from "@/lib/inbox/pessoal";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ bloqueado: z.boolean() }).strict();

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const organizationId = authz.org.orgId;
  const { id } = await ctx.params;

  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  const { bloqueado } = corpo.data;

  const sessao = await createClient();
  const { data } = await sessao
    .from("conversations")
    .select("contact_id, is_group, contacts:contact_id (is_blocked, blocked_reason, is_personal, personal_owner_user_id)")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const conversa = data as unknown as {
    contact_id: string | null;
    is_group: boolean | null;
    contacts: ({ is_blocked: boolean; blocked_reason: string | null } & ContatoDaMarcaPessoal) | null;
  } | null;
  const ator = { type: "user" as const, id: authz.user.id, role: authz.org.role };
  if (!conversa || !podeVerPessoal(ator, conversa.contacts)) {
    return fail("not_found", t("Conversa não encontrada."), 404, { requestId });
  }
  if (conversa.is_group || !conversa.contact_id || !conversa.contacts) {
    return fail("state_conflict", t("Grupo não pode ser bloqueado."), 409, { requestId });
  }
  if (conversa.contacts.is_blocked === bloqueado) return ok({ bloqueado }, { requestId });
  if (!bloqueado && conversa.contacts.blocked_reason !== "manual") {
    return fail(
      "forbidden",
      t("Este contato pediu para não receber mensagens. Só o administrador desbloqueia, na ficha do contato."),
      403,
      { requestId },
    );
  }

  const admin = createAdminClient();
  // A condição repete o que foi lido: um PARAR que chegue no meio não é desfeito.
  const alvo = admin
    .from("contacts")
    .update(
      bloqueado
        ? { is_blocked: true, blocked_reason: "manual", blocked_at: new Date().toISOString() }
        : { is_blocked: false, blocked_reason: null, blocked_at: null },
    )
    .eq("organization_id", organizationId)
    .eq("id", conversa.contact_id);
  const { data: mudou, error } = await (
    bloqueado ? alvo.eq("is_blocked", false) : alvo.eq("is_blocked", true).eq("blocked_reason", "manual")
  ).select("id");
  if (error) return fail("internal_error", t("Não consegui salvar."), 500, { requestId });
  if (!mudou?.length) {
    return fail("state_conflict", t("O bloqueio deste contato mudou agora. Atualize e tente de novo."), 409, { requestId });
  }

  if (bloqueado) {
    // O que já estava por ler deixa de contar; o bloqueio vale mesmo se isto falhar.
    await admin
      .from("conversations")
      .update({ unread_count_for_assignee: 0 })
      .eq("organization_id", organizationId)
      .eq("contact_id", conversa.contact_id)
      .gt("unread_count_for_assignee", 0);
  }

  await audit({
    action: bloqueado ? "contact.blocked" : "contact.unblocked",
    organizationId,
    actorUserId: authz.user.id,
    resourceType: "contact",
    resourceId: conversa.contact_id,
    requestId,
    metadata: { reason: "manual", contact_id: conversa.contact_id, conversation_id: id, origem: "menu_da_conversa" },
  });
  return ok({ bloqueado }, { requestId });
}
