/** GET /api/v1/conversations/{id}/programas?busca= : os programas achados e o que este cliente já pediu. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { lerPedidosDoCliente, lerProgramas } from "@/lib/programas/banco";
import { abrirConversa } from "@/lib/programas/conversa";
import { procurarProgramas } from "@/lib/programas/lista";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const LIMITE = 20;

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const porta = await abrirConversa((await ctx.params).id, requestId);
  if (!porta.ok) return porta.response;
  const busca = (new URL(req.url).searchParams.get("busca") ?? "").trim().slice(0, 120);
  try {
    const admin = createAdminClient();
    const [todos, pedidos] = await Promise.all([lerProgramas(admin, porta.p.org), lerPedidosDoCliente(admin, porta.p.org, porta.p.contactId)]);
    const achados = procurarProgramas(todos, busca);
    return ok({ programas: achados.slice(0, LIMITE), total: achados.length, pedidos }, { requestId });
  } catch {
    return fail("internal_error", "Erro ao ler a lista de programas.", 500, { requestId });
  }
}
