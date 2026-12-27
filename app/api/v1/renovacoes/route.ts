/** GET /api/v1/renovacoes?filtro=&busca= : as vendas que vencem, da mais próxima à mais distante. Só gestor. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { casaTodasAsPalavras, palavrasDaBusca } from "@/lib/inbox/termo-de-busca";
import { lerRenovacoes } from "@/lib/renovacoes/banco";
import { FILTROS, cabeNoFiltro, hojeEmSaoPaulo, montarLista } from "@/lib/renovacoes/lista";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const LIMITE = 300;
const parametros = z.object({ filtro: z.enum(FILTROS).default("30"), busca: z.string().trim().max(120).default("") });

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "renovacoes" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("renovacoes", auth.org.orgId, requestId);
  if (fechada) return fechada;
  const lido = parametros.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!lido.success) return fail("validation_failed", "Filtro inválido.", 422, { requestId });
  try {
    const todas = montarLista(await lerRenovacoes(createAdminClient(), auth.org.orgId), hojeEmSaoPaulo());
    const palavras = palavrasDaBusca(lido.data.busca);
    const achadas = todas.filter(
      (r) => cabeNoFiltro(r, lido.data.filtro) && casaTodasAsPalavras(palavras, [r.nome, r.telefone, r.email, r.produto, r.equipamento, r.vendedor]),
    );
    if (lido.data.filtro === "encerradas" || lido.data.filtro === "todas") achadas.reverse();
    return ok(
      {
        linhas: achadas.slice(0, LIMITE),
        total: achadas.length,
        contagem: Object.fromEntries(FILTROS.map((f) => [f, todas.filter((r) => cabeNoFiltro(r, f)).length])),
      },
      { requestId },
    );
  } catch {
    return fail("internal_error", "Erro ao ler as renovações.", 500, { requestId });
  }
}
