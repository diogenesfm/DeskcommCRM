/**
 * POST /api/v1/renovacoes/{id}/mensagem {conversation_id} : deixa o convite de renovação pronto no
 * campo de texto da conversa. Nada é enviado aqui: quem envia é a pessoa, depois de ler.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { samePhone } from "@/lib/channels/phone-variants";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { criarRascunho } from "@/lib/inbox/rascunho-sugerido";
import { hojeEmSaoPaulo, textoDoConvite } from "@/lib/renovacoes/lista";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpo = z.object({ conversation_id: z.uuid() });

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "renovacoes" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("renovacoes", auth.org.orgId, requestId);
  if (fechada) return fechada;
  const org = auth.org.orgId;
  const { id } = await ctx.params;
  const lido = corpo.safeParse(await req.json().catch(() => null));
  if (!lido.success || !z.uuid().safeParse(id).success) return fail("validation_failed", "Confira a venda e a conversa.", 422, { requestId });

  const admin = createAdminClient();
  // A conversa vem pela sessão: quem não a enxerga não escreve nela.
  const sessao = await createClient();
  const [venda, conversa] = await Promise.all([
    admin.from("renovacoes").select("nome, telefone, produto, vence_em, contact_id").eq("organization_id", org).eq("id", id).maybeSingle(),
    sessao.from("conversations").select("contact_id, contact:contacts(phone_number)").eq("organization_id", org).eq("id", lido.data.conversation_id).maybeSingle(),
  ]);
  if (venda.error || conversa.error) return fail("internal_error", "Não consegui ler a venda.", 500, { requestId });
  if (!venda.data || !conversa.data) return fail("not_found", "Venda ou conversa não encontrada.", 404, { requestId });
  const contato = conversa.data as unknown as { contact_id: string | null; contact: { phone_number: string | null } | null };
  const mesmoCliente =
    (venda.data.contact_id && venda.data.contact_id === contato.contact_id) ||
    (venda.data.telefone && contato.contact?.phone_number && samePhone(venda.data.telefone, contato.contact.phone_number));
  if (!mesmoCliente) return fail("validation_failed", "Esta conversa é de outro cliente.", 422, { requestId });

  const rascunho = await criarRascunho(admin, {
    organizationId: org,
    conversationId: lido.data.conversation_id,
    texto: textoDoConvite(venda.data, hojeEmSaoPaulo()),
    origem: "Renovações",
  });
  if (!rascunho.ok) return fail("internal_error", "Não consegui preparar a mensagem.", 500, { requestId });
  const { error } = await admin
    .from("renovacoes")
    .update({ preparada_em: new Date().toISOString(), contact_id: contato.contact_id, updated_at: new Date().toISOString() })
    .eq("organization_id", org)
    .eq("id", id);
  if (error) return fail("internal_error", "Não consegui registrar a mensagem.", 500, { requestId });
  return ok({ url: rascunho.url }, { requestId });
}
