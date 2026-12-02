/**
 * GET /api/v1/relatorios-da-equipe?de=AAAA-MM-DD&ate=AAAA-MM-DD
 *   Os relatórios do período (padrão: últimos 7 dias), com o nome da pessoa.
 *
 * Só admin. Leitura pela sessão: a RLS de `relatorios_da_equipe` também exige admin.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { ok, fail } from "@/lib/api/wrappers";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const COLUNAS_DO_RELATORIO =
  "id, membro_id, data, c, checklist, obs, ausente, nota, aviso, situacao, texto, updated_at, membro:equipe_avisos!relatorios_da_equipe_organization_id_membro_id_fkey(nome, apelido, empresa)";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "relatorios_da_equipe" });
  if (!auth.ok) return auth.response;
  const p = req.nextUrl.searchParams;
  const ate = dia.safeParse(p.get("ate")).success ? (p.get("ate") as string) : new Date().toISOString().slice(0, 10);
  const de = dia.safeParse(p.get("de")).success
    ? (p.get("de") as string)
    : new Date(Date.parse(`${ate}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
  if (de > ate) return fail("validation_failed", "Período inválido.", 422, { requestId });

  const { data, error } = await (await createClient())
    .from("relatorios_da_equipe")
    .select(COLUNAS_DO_RELATORIO)
    .eq("organization_id", auth.org.orgId)
    .gte("data", de)
    .lte("data", ate)
    .order("data", { ascending: false })
    .limit(500);
  if (error) return fail("internal_error", "Erro ao listar os relatórios.", 500, { requestId });
  return ok(data ?? [], { requestId, meta: { de, ate } });
}
