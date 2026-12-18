/**
 * Grade de permissões por cargo (docs/specs/permissoes-por-cargo.md).
 *
 * GET    → recursos (fábrica, teto, padrão da empresa) e exceções por pessoa.
 * PUT    → { recurso, cargo, nivel | null }: padrão da empresa para um cargo.
 * DELETE → volta a grade inteira dos cargos à fábrica (exceções ficam).
 *
 * Só o Administrador. Escrita pelo `service_role`, sempre com o
 * `organization_id` da org ativa; nunca do corpo.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { invalidarOrg } from "@/lib/auth/cache-curto";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { linhaDoCargo, montarGrade, validarEscrita, type RecusaDaEscrita } from "@/lib/permissoes/escrita";
import { recursoPorId } from "@/lib/permissoes/recursos";
import { CARGOS, NIVEIS, type Nivel } from "@/lib/permissoes/tipos";
import { createAdminClient } from "@/lib/supabase/admin";

const MENSAGEM_DA_RECUSA: Record<RecusaDaEscrita, string> = {
  recurso_desconhecido: "Recurso desconhecido.",
  recurso_fixo: "Este recurso é pessoal e não entra na grade.",
  cargo_admin_fixo: "O Administrador sempre gerencia tudo.",
  acima_do_teto: "Este cargo não pode receber mais acesso neste recurso.",
};

export async function GET() {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "permissoes" });
  if (!authz.ok) return authz.response;
  const db = createAdminClient();
  const org = authz.org.orgId;
  const [doCargo, daPessoa, membros] = await Promise.all([
    db.from("permissoes_do_cargo").select("recurso, cargo, nivel").eq("organization_id", org),
    db.from("permissoes_da_pessoa").select("user_id, recurso, nivel").eq("organization_id", org),
    db.from("user_organizations").select("user_id, role").eq("organization_id", org).is("revoked_at", null),
  ]);
  if (doCargo.error || daPessoa.error || membros.error)
    return fail("internal_error", "Não foi possível ler as permissões.", 500, { requestId });
  const cargoDe = new Map(((membros.data ?? []) as Array<{ user_id: string; role: string }>).map((m) => [m.user_id, m.role]));
  return ok(montarGrade(doCargo.data ?? [], daPessoa.data ?? [], cargoDe), { requestId });
}

const corpoDoCargo = z
  .object({
    recurso: z.string().min(1).max(200),
    cargo: z.enum(CARGOS as unknown as [string, ...string[]]),
    nivel: z.enum(NIVEIS as unknown as [string, ...string[]]).nullable(),
  })
  .strict();

export async function PUT(req: NextRequest) {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "permissoes" });
  if (!authz.ok) return authz.response;
  const parsed = corpoDoCargo.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_error", "Confira o recurso, o cargo e o nível.", 400, { requestId });
  const { recurso, cargo } = parsed.data as { recurso: string; cargo: (typeof CARGOS)[number] };
  const nivel = parsed.data.nivel as Nivel | null;
  const r = recursoPorId(recurso);
  const validacao = validarEscrita(recurso, cargo, nivel ?? r?.fabrica[cargo] ?? "nenhum");
  if (!validacao.ok) return fail(validacao.codigo, MENSAGEM_DA_RECUSA[validacao.codigo], 422, { requestId });

  const db = createAdminClient();
  const org = authz.org.orgId;
  const anterior = await db
    .from("permissoes_do_cargo")
    .select("nivel")
    .eq("organization_id", org)
    .eq("recurso", recurso)
    .eq("cargo", cargo)
    .maybeSingle();
  if (anterior.error) return fail("internal_error", "Não foi possível ler a permissão.", 500, { requestId });
  const antes = ((anterior.data as { nivel?: Nivel } | null)?.nivel ?? r!.fabrica[cargo]) as Nivel;

  const linha = linhaDoCargo(recurso, cargo, nivel);
  const escrita =
    linha.acao === "apagar"
      ? await db.from("permissoes_do_cargo").delete().eq("organization_id", org).eq("recurso", recurso).eq("cargo", cargo)
      : await db.from("permissoes_do_cargo").upsert(
          { organization_id: org, recurso, cargo, nivel: linha.nivel, updated_by: authz.user.id, updated_at: new Date().toISOString() },
          { onConflict: "organization_id,recurso,cargo" },
        );
  if (escrita.error) return fail("internal_error", "Não foi possível salvar a permissão.", 500, { requestId });

  const depois = linha.acao === "apagar" ? r!.fabrica[cargo] : linha.nivel;
  invalidarOrg(org);
  void audit({
    action: "team.permission_changed",
    organizationId: org,
    actorUserId: authz.user.id,
    resourceType: "permissao",
    resourceId: null, // o recurso (texto) vai na metadata: a coluna é uuid
    requestId,
    metadata: { alvo: "cargo", cargo, recurso, antes, depois },
  });
  return ok({ recurso, cargo, nivel: depois }, { requestId });
}

export async function DELETE() {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "permissoes" });
  if (!authz.ok) return authz.response;
  const db = createAdminClient();
  const org = authz.org.orgId;
  const antes = await db.from("permissoes_do_cargo").select("recurso, cargo, nivel").eq("organization_id", org);
  if (antes.error) return fail("internal_error", "Não foi possível ler as permissões.", 500, { requestId });
  const { error } = await db.from("permissoes_do_cargo").delete().eq("organization_id", org);
  if (error) return fail("internal_error", "Não foi possível voltar ao padrão.", 500, { requestId });
  invalidarOrg(org);
  void audit({
    action: "team.permission_changed",
    organizationId: org,
    actorUserId: authz.user.id,
    resourceType: "permissao",
    requestId,
    metadata: { alvo: "grade_inteira", antes: antes.data ?? [], depois: [] },
  });
  return ok({ restaurado: true }, { requestId });
}
