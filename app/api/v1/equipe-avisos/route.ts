/**
 * GET  /api/v1/equipe-avisos — o cadastro da equipe que recebe avisos (ativos e inativos, sem os removidos).
 * POST /api/v1/equipe-avisos — inclui uma pessoa.
 *
 * Só admin: quem recebe aviso e com qual telefone é decisão de quem administra a
 * empresa (docs/specs/avisos-e-relatorios-da-equipe.md, seção 1). A leitura é
 * pela sessão (a RLS também exige admin); a escrita é do servidor, depois do papel.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { campoRepetido, COLUNAS_DA_EQUIPE, membroDaEquipeSchema } from "@/lib/avisos-equipe/equipe";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "equipe_avisos" });
  if (!auth.ok) return auth.response;
  const sessao = await createClient();
  const { data, error } = await sessao
    .from("equipe_avisos")
    .select(COLUNAS_DA_EQUIPE)
    .eq("organization_id", auth.org.orgId)
    .is("arquivado_em", null)
    .order("empresa", { ascending: true, nullsFirst: false })
    .order("nome", { ascending: true });
  if (error) return fail("internal_error", "Erro ao listar a equipe.", 500, { requestId });
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "equipe_avisos" });
  if (!auth.ok) return auth.response;

  const parsed = membroDaEquipeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Confira os dados da pessoa.", 422, {
      requestId,
      details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  const v = parsed.data;
  const { data, error } = await createAdminClient()
    .from("equipe_avisos")
    .insert({
      organization_id: auth.org.orgId,
      nome: v.nome,
      telefone: v.telefone,
      empresa: v.empresa ?? null,
      funcao: v.funcao ?? null,
      apelido: v.apelido ?? null,
      campos_do_relatorio: v.campos_do_relatorio ?? [],
      ativo: v.ativo ?? true,
      created_by: auth.user.id,
    })
    .select(COLUNAS_DA_EQUIPE)
    .single();
  if (error) {
    const campo = campoRepetido(error.message);
    if (campo) {
      return fail("conflict", campo === "telefone" ? "Este telefone já está na equipe." : "Este apelido já está em uso.", 409, {
        requestId,
        details: { campo },
      });
    }
    return fail("internal_error", "Não consegui incluir a pessoa.", 500, { requestId });
  }

  void audit({
    action: "equipe_avisos.created",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    resourceType: "equipe_avisos",
    resourceId: data.id,
    requestId,
  });
  return ok(data, { requestId });
}
