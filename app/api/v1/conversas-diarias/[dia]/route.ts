import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH /api/v1/conversas-diarias/<dia> — o que a pessoa escreve à mão no dia
 * (manager+): conversas do Instagram e observação. `null` limpa. O dia precisa
 * já estar gravado; nada mais da linha muda.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { TABELA } from "@/lib/conversas-diarias/calculo";
import { autorizar, falhou, lerCorpo } from "@/lib/conversas-diarias/rota";
import { diaValido } from "@/lib/operacao/regras";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z
  .object({
    instagram_manual: z.number().int().min(0).max(100_000).nullable().optional(),
    observacao: z
      .string()
      .trim()
      .max(1000)
      .transform((v) => v || null)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined));

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ dia: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const a = await autorizar("manager");
  if (!a.ok) return a.resposta;
  const { dia } = await params;
  if (!diaValido(dia)) return fail("validation_failed", a.t("Data inválida."), 422, { requestId: a.requestId });
  const corpo = await lerCorpo(req, corpoSchema, a);
  if (!corpo.ok) return corpo.resposta;

  const { data, error } = await createAdminClient()
    .from(TABELA)
    .update({ ...corpo.dados, updated_at: new Date().toISOString() })
    .eq("organization_id", a.orgId)
    .eq("dia", dia)
    .select("id, instagram_manual, observacao")
    .maybeSingle();
  if (error) return falhou(a, "anotar", new Error(error.message));
  if (!data) return fail("not_found", a.t("Este dia ainda não foi contado."), 404, { requestId: a.requestId });
  const salvo = data as { id: string; instagram_manual: number | null; observacao: string | null };
  void audit({
    action: "conversas_diarias.dia_anotado",
    organizationId: a.orgId,
    actorUserId: a.userId,
    resourceType: "conversas_diarias",
    resourceId: salvo.id,
    requestId: a.requestId,
    metadata: { dia, campos: Object.keys(corpo.dados), instagram_manual: salvo.instagram_manual },
  });
  return ok({ dia, instagram_manual: salvo.instagram_manual, observacao: salvo.observacao }, { requestId: a.requestId });
}
