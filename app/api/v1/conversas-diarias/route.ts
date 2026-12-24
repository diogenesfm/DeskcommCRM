import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversas-diarias — recalcula um dia ou intervalo (manager+).
 *
 * Corpo: `{ de, ate }`. Refaz a conta das mensagens; o Instagram e a observação
 * que a pessoa escreveu ficam, e dia importado não é tocado.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { calcularIntervalo, lerContexto } from "@/lib/conversas-diarias/calculo";
import { TETO_DE_RECALCULO } from "@/lib/conversas-diarias/regras";
import { autorizar, falhou, lerCorpo } from "@/lib/conversas-diarias/rota";
import { diaValido } from "@/lib/operacao/regras";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const dia = z.string().refine(diaValido);
const corpoSchema = z.object({ de: dia, ate: dia }).strict();

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const a = await autorizar("manager");
  if (!a.ok) return a.resposta;
  const corpo = await lerCorpo(req, corpoSchema, a);
  if (!corpo.ok) return corpo.resposta;
  const { de, ate } = corpo.dados;
  const dias = (Date.parse(ate) - Date.parse(de)) / 86_400_000 + 1;
  if (dias < 1 || dias > TETO_DE_RECALCULO) {
    return fail("validation_failed", a.t("Escolha um intervalo de até 100 dias."), 422, { requestId: a.requestId });
  }
  try {
    const admin = createAdminClient();
    const linhas = await calcularIntervalo(admin, await lerContexto(admin, a.orgId), de, ate);
    if (linhas.length) {
      void audit({
        action: "conversas_diarias.calculadas",
        organizationId: a.orgId,
        actorUserId: a.userId,
        resourceType: "conversas_diarias",
        requestId: a.requestId,
        metadata: { de, ate, dias: linhas.length, origem: "tela" },
      });
    }
    return ok({ recalculados: linhas.length }, { requestId: a.requestId });
  } catch (err) {
    return falhou(a, "recalcular", err);
  }
}
