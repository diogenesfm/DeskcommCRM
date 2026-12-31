/**
 * POST /api/v1/conversations/{id}/programas/mensagem {programa_id} ou {pedido_id} : deixa pronta, no campo de texto,
 * a mensagem do programa disponível ou a resposta do pedido deste cliente. Quem envia é a pessoa.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { criarRascunho } from "@/lib/inbox/rascunho-sugerido";
import { lerPedidosDoCliente } from "@/lib/programas/banco";
import { abrirConversa } from "@/lib/programas/conversa";
import { mensagemSchema } from "@/lib/programas/esquema";
import { textoDoDisponivel, textoDoNaoConseguimos } from "@/lib/programas/lista";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type Encontrado = { nome: string; versoes: string | null; valor: string | null };

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const porta = await abrirConversa((await ctx.params).id, requestId);
  if (!porta.ok) return porta.response;
  const { p } = porta;
  const lido = mensagemSchema.safeParse(await req.json().catch(() => null));
  if (!lido.success) return fail("validation_failed", "Escolha o programa.", 422, { requestId });
  const admin = createAdminClient();
  const programa = async (id: string): Promise<Encontrado | null> => {
    const { data, error } = await admin.from("programas").select("nome, versoes, valor").eq("organization_id", p.org).eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data as Encontrado | null;
  };
  try {
    let texto: string;
    let pedidoId: string | null = null;
    if ("programa_id" in lido.data) {
      const achado = await programa(lido.data.programa_id);
      if (!achado) return fail("not_found", "Programa não encontrado.", 404, { requestId });
      texto = textoDoDisponivel(p.nome, achado);
    } else {
      pedidoId = lido.data.pedido_id;
      const pedido = (await lerPedidosDoCliente(admin, p.org, p.contactId)).find((x) => x.id === pedidoId);
      if (!pedido) return fail("not_found", "Pedido não encontrado nesta conversa.", 404, { requestId });
      if (pedido.situacao === "aberta") return fail("state_conflict", "A equipe ainda não respondeu a esta solicitação.", 409, { requestId });
      texto =
        pedido.situacao === "conseguimos"
          ? // Tirado da lista depois da resposta: vale o nome pedido, sem valor.
            textoDoDisponivel(p.nome, (pedido.programa_id ? await programa(pedido.programa_id) : null) ?? { nome: pedido.programa, versoes: null, valor: null }, true)
          : textoDoNaoConseguimos(p.nome, pedido.programa, pedido.motivo ?? "", pedido.alternativa);
    }
    const rascunho = await criarRascunho(admin, { organizationId: p.org, conversationId: p.conversaId, texto, origem: "Programas" });
    if (!rascunho.ok) return fail("internal_error", "Não consegui preparar a mensagem.", 500, { requestId });
    if (pedidoId) await admin.from("programa_pedidos").update({ mensagem_preparada_em: new Date().toISOString() }).eq("organization_id", p.org).eq("id", pedidoId);
    return ok({ url: rascunho.url }, { requestId });
  } catch {
    return fail("internal_error", "Não consegui preparar a mensagem.", 500, { requestId });
  }
}
