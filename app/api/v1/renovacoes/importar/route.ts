/**
 * POST /api/v1/renovacoes/importar : grava as vendas lidas da planilha, ou uma digitada. Só gestor.
 * Chave de licença não entra: o navegador já a descarta, e aqui o texto passa pela mesma limpeza.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { normalizePhoneBR } from "@/lib/channels/phone-variants";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { gravarRenovacoes } from "@/lib/renovacoes/banco";
import { lerData, semChave } from "@/lib/renovacoes/planilha";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const texto = (teto: number) => z.string().trim().max(teto).transform((s) => semChave(s).slice(0, teto));
const opcional = (teto: number) => texto(teto).nullish().transform((s) => s || null);
const data = z.string().refine((s) => lerData(s) === s);
const linha = z
  .object({
    nome: texto(160).pipe(z.string().min(1)),
    telefone: z.string().max(40).nullish().transform((s) => normalizePhoneBR(s)),
    email: z.string().trim().toLowerCase().max(200).pipe(z.email()).nullish().transform((s) => s ?? null),
    produto: texto(200).pipe(z.string().min(1)),
    quantidade: z.number().int().min(1).max(9999),
    valor_centavos: z.number().int().min(0).max(1e11).nullish().transform((v) => v ?? null),
    comprado_em: data,
    vence_em: data,
    prazo_estimado: z.boolean().default(false),
    vendedor: opcional(120),
    equipamento: opcional(200),
  })
  .refine((l) => l.vence_em >= l.comprado_em);
const corpo = z.object({ linhas: z.array(linha).min(1).max(2000) });

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "renovacoes" });
  if (!auth.ok) return auth.response;
  const fechada = await funcaoFechada("renovacoes", auth.org.orgId, requestId);
  if (fechada) return fechada;
  const lido = corpo.safeParse(await req.json().catch(() => null));
  if (!lido.success) return fail("validation_failed", "Confira as vendas: nome, produto, compra e vencimento são obrigatórios.", 422, { requestId });
  try {
    const resultado = await gravarRenovacoes(createAdminClient(), auth.org.orgId, auth.user.id, lido.data.linhas);
    void audit({
      action: "renovacoes.importadas",
      organizationId: auth.org.orgId,
      actorUserId: auth.user.id,
      resourceType: "renovacoes",
      resourceId: auth.org.orgId,
      requestId,
      metadata: resultado,
    });
    return ok(resultado, { requestId });
  } catch {
    return fail("internal_error", "Não consegui gravar as vendas. Importe de novo: o que já entrou não repete.", 500, { requestId });
  }
}
