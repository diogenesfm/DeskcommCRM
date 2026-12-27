/**
 * POST /api/v1/messages/[id]/favorita — põe ou tira a estrela da mensagem SÓ
 * para quem pede (docs/specs/acoes-da-mensagem.md). Corpo: `{ "favorita": true }`.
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

const corpoSchema = z.object({ favorita: z.boolean() }).strict();

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "messages" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const organizationId = authz.org.orgId;
  const { id } = await ctx.params;

  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success || !z.uuid().safeParse(id).success) {
    return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  }

  const sessao = await createClient();
  const { data } = await sessao
    .from("messages")
    .select("id, conversation_id, conversations:conversation_id!inner (contacts:contact_id (is_personal, personal_owner_user_id))")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const mensagem = data as unknown as {
    conversation_id: string;
    conversations: { contacts: ContatoDaMarcaPessoal | null };
  } | null;
  const ator = { type: "user" as const, id: authz.user.id, role: authz.org.role };
  if (!mensagem || !podeVerPessoal(ator, mensagem.conversations.contacts)) {
    return fail("not_found", t("Mensagem não encontrada."), 404, { requestId });
  }

  const tabela = createAdminClient().from("mensagens_favoritas" as never);
  const { error } = corpo.data.favorita
    ? await tabela.upsert(
        {
          organization_id: organizationId,
          message_id: id,
          conversation_id: mensagem.conversation_id,
          user_id: authz.user.id,
        } as never,
        { onConflict: "message_id,user_id", ignoreDuplicates: true },
      )
    : await tabela
        .delete()
        .eq("organization_id", organizationId)
        .eq("message_id", id)
        .eq("user_id", authz.user.id);
  if (error) return fail("internal_error", t("Não consegui salvar."), 500, { requestId });

  void audit({
    action: corpo.data.favorita ? "message.favorited" : "message.unfavorited",
    organizationId,
    actorUserId: authz.user.id,
    resourceType: "message",
    resourceId: id,
    requestId,
    metadata: { conversation_id: mensagem.conversation_id },
  });
  return ok({ id, favorita: corpo.data.favorita }, { requestId });
}
