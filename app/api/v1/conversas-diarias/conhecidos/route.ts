import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversas-diarias/conhecidos — a base de contatos que a empresa
 * já tinha antes do CRM (admin). Corpo: `{ texto }`, a lista de telefones ou o
 * CSV de contatos.
 *
 * Só o hash de cada telefone fica guardado (`contatos_conhecidos`). Quem está
 * nela deixa de contar como lead novo; os dias já gravados mudam no recálculo.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { FONTE_IMPORTADA, telefonesDoTexto } from "@/lib/conversas-diarias/regras";
import { autorizar, falhou, lerCorpo } from "@/lib/conversas-diarias/rota";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ texto: z.string().min(1).max(5_000_000) }).strict();
const LOTE = 5000;

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const a = await autorizar("admin");
  if (!a.ok) return a.resposta;
  const corpo = await lerCorpo(req, corpoSchema, a);
  if (!corpo.ok) return corpo.resposta;
  const telefones = telefonesDoTexto(corpo.dados.texto);
  if (!telefones.length) {
    return fail("validation_failed", a.t("Não encontrei nenhum telefone no arquivo."), 422, { requestId: a.requestId });
  }
  const admin = createAdminClient();
  let novos = 0;
  for (let i = 0; i < telefones.length; i += LOTE) {
    const { data, error } = await admin.rpc("fn_registrar_contatos_conhecidos", {
      p_org: a.orgId,
      p_telefones: telefones.slice(i, i + LOTE),
      p_origem: FONTE_IMPORTADA,
    });
    if (error) return falhou(a, "conhecidos", new Error(error.message));
    novos += Number(data ?? 0);
  }
  if (novos) {
    void audit({
      action: "conversas_diarias.conhecidos_importados",
      organizationId: a.orgId,
      actorUserId: a.userId,
      resourceType: "conversas_diarias",
      requestId: a.requestId,
      metadata: { lidos: telefones.length, novos },
    });
  }
  return ok({ lidos: telefones.length, novos }, { requestId: a.requestId });
}
