/** GET /api/v1/programas?busca= : a lista de programas que a empresa instala. Do atendente para cima. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { lerProgramas } from "@/lib/programas/banco";
import { procurarProgramas } from "@/lib/programas/lista";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const LIMITE = 300;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "programas" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("programas", auth.org.orgId, requestId);
  if (fechada) return fechada;
  const busca = (new URL(req.url).searchParams.get("busca") ?? "").slice(0, 120);
  try {
    const todos = await lerProgramas(createAdminClient(), auth.org.orgId);
    const achados = procurarProgramas(todos, busca);
    return ok({ programas: achados.slice(0, LIMITE), total: achados.length, na_lista: todos.length }, { requestId });
  } catch {
    return fail("internal_error", "Erro ao ler a lista de programas.", 500, { requestId });
  }
}
