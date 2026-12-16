/**
 * POST /api/v1/conversations/[id]/limpar — "Limpar conversa" do menu do botão
 * direito (docs/specs/menu-do-botao-direito.md). Oculta no CRM, para toda a
 * equipe, as mensagens RECEBIDAS e não apagadas que existem agora — a mesma regra
 * do "Ocultar no CRM" por mensagem, e o mesmo papel (gerente). Nada é apagado no
 * WhatsApp nem no banco. Corpo: `{ "desfazer"?: boolean }`; desfazer devolve só
 * o que a limpeza ocultou. A prévia da lista acompanha, como no ocultar.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { lerMencoesDeGrupo, textoComMencoesResolvidas } from "@/lib/messaging/mencoes-de-grupo";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const PREVIA_OCULTA = "Mensagem ocultada no CRM";
const corpoSchema = z.object({ desfazer: z.boolean().optional() }).strict();

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "messages" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });

  const corpo = corpoSchema.safeParse(await req.json().catch(() => ({})));
  if (!corpo.success) return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  const desfazer = corpo.data.desfazer === true;

  const sessao = await createClient();
  const { data: visivel } = await sessao
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!visivel) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });

  const admin = createAdminClient();
  const { data: mudou, error } = await (admin as unknown as {
    rpc: (f: string, a: Record<string, unknown>) => PromiseLike<{ data: number | null; error: unknown }>;
  }).rpc("fn_limpar_conversa", {
    p_organization_id: authz.org.orgId,
    p_conversation_id: id,
    p_user_id: authz.user.id,
    p_desfazer: desfazer,
  });
  if (error) return fail("internal_error", t("Não consegui limpar a conversa."), 500, { requestId });

  // A prévia da lista não pode seguir mostrando o texto que a limpeza ocultou
  // (nem a frase de ocultada depois de desfazer). Só se a ÚLTIMA mensagem é
  // recebida; o compare-and-set evita sobrescrever uma mensagem que chegou agora.
  const { data: ultima } = await admin
    .from("messages")
    .select("id, direction, body, type, metadata, revoked_at")
    .eq("organization_id", authz.org.orgId)
    .eq("conversation_id", id)
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (ultima && ultima.direction === "inbound" && !ultima.revoked_at) {
    const previa = previaDaMensagem(
      textoComMencoesResolvidas(ultima.body, lerMencoesDeGrupo(ultima.metadata)),
      ultima.type,
    );
    await admin
      .from("conversations")
      .update({ last_message_preview: desfazer ? previa : PREVIA_OCULTA })
      .eq("id", id)
      .eq("organization_id", authz.org.orgId)
      .eq("last_message_preview", desfazer ? PREVIA_OCULTA : previa);
  }

  void audit({
    action: desfazer ? "conversation.clear_undone" : "conversation.cleared",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: { mensagens: mudou ?? 0 },
  });
  return ok({ id, mensagens: mudou ?? 0, desfeita: desfazer }, { requestId });
}
