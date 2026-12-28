/**
 * POST /api/v1/conversations/{id}/programas/solicitar : registra o pedido de um programa fora da lista, cria a tarefa
 * de quem verifica e deixa a mensagem pronta no campo de texto. Nada é enviado aqui.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { portaDaAplicacao } from "@/lib/db";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { criarRascunho } from "@/lib/inbox/rascunho-sugerido";
import { registrarPedido } from "@/lib/programas/banco";
import { abrirConversa } from "@/lib/programas/conversa";
import { pedidoSchema } from "@/lib/programas/esquema";
import { textoDaSolicitacao } from "@/lib/programas/lista";
import { hojeEmSaoPaulo } from "@/lib/renovacoes/lista";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const porta = await abrirConversa((await ctx.params).id, requestId);
  if (!porta.ok) return porta.response;
  const { p } = porta;
  const lido = pedidoSchema.safeParse(await req.json().catch(() => null));
  if (!lido.success || lido.data.responder_ate < hojeEmSaoPaulo()) {
    return fail("validation_failed", "Diga o programa e até quando responder ao cliente, a partir de hoje.", 422, { requestId });
  }
  const admin = createAdminClient();
  let pedido;
  try {
    pedido = await registrarPedido(admin, portaDaAplicacao(), { org: p.org, userId: p.userId, contactId: p.contactId, demandaId: p.demandaId, pedido: lido.data, requestId });
  } catch {
    return fail("internal_error", "Não consegui registrar a solicitação. Tente de novo.", 500, { requestId });
  }
  if (pedido.ja_pedido) return ok({ ...pedido, url: null }, { requestId });
  // Quantidades e identificadores, nunca o que o cliente contou.
  void audit({ action: "programas.solicitado", organizationId: p.org, actorUserId: p.userId, resourceType: "programa_pedidos", resourceId: pedido.pedido_id, requestId, metadata: { conversation_id: p.conversaId } });
  const rascunho = await criarRascunho(admin, { organizationId: p.org, conversationId: p.conversaId, texto: textoDaSolicitacao(p.nome, lido.data), origem: "Programas" });
  // O pedido já vale: sem o rascunho, a pessoa escreve a mensagem.
  return ok({ ...pedido, url: rascunho.ok ? rascunho.url : null }, { requestId });
}
