/**
 * GET /api/v1/conversas-diarias/exportar?de=&ate= — o CSV dos dias (manager+).
 * As mesmas colunas que a importação lê.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { lerContexto, lerLinhas } from "@/lib/conversas-diarias/calculo";
import { paraCsv } from "@/lib/conversas-diarias/regras";
import { autorizar, falhou } from "@/lib/conversas-diarias/rota";
import { diaValido } from "@/lib/operacao/regras";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const dia = z.string().refine(diaValido);
const querySchema = z.object({ de: dia, ate: dia });

export async function GET(req: NextRequest): Promise<Response> {
  const a = await autorizar("manager");
  if (!a.ok) return a.resposta;
  const q = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) return fail("validation_failed", a.t("Query inválida."), 422, { requestId: a.requestId });
  try {
    const admin = createAdminClient();
    const { fuso } = await lerContexto(admin, a.orgId);
    const linhas = await lerLinhas(admin, a.orgId, q.data.de, q.data.ate);
    void audit({
      action: "conversas_diarias.exportadas",
      organizationId: a.orgId,
      actorUserId: a.userId,
      resourceType: "conversas_diarias",
      requestId: a.requestId,
      metadata: { ...q.data, dias: linhas.length },
    });
    return new Response(paraCsv(linhas, fuso), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="conversas-diarias-${q.data.de}-a-${q.data.ate}.csv"`,
        "cache-control": "no-store",
        "x-request-id": a.requestId,
      },
    });
  } catch (err) {
    return falhou(a, "exportar", err);
  }
}
