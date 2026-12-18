/**
 * Exceções por pessoa na grade de permissões (docs/specs/permissoes-por-cargo.md).
 *
 * PUT    → { user_id, recurso, nivel }: exceção de uma pessoa da org ativa.
 * DELETE → ?user_id&recurso: a pessoa volta ao padrão do cargo.
 *
 * Só o Administrador; a pessoa tem de ser membro ativo da MESMA org, e nunca
 * Administrador (ele é sempre "gerenciar"). O teto é o do cargo dela agora.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { invalidarOrg } from "@/lib/auth/cache-curto";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { linhaDaPessoa, validarEscrita, type RecusaDaEscrita } from "@/lib/permissoes/escrita";
import { nivelEfetivo } from "@/lib/permissoes/nivel";
import { recursoPorId } from "@/lib/permissoes/recursos";
import { NIVEIS, ehCargo, type Cargo, type Nivel } from "@/lib/permissoes/tipos";
import { createAdminClient } from "@/lib/supabase/admin";

const MENSAGEM_DA_RECUSA: Record<RecusaDaEscrita, string> = {
  recurso_desconhecido: "Recurso desconhecido.",
  recurso_fixo: "Este recurso é pessoal e não entra na grade.",
  cargo_admin_fixo: "O Administrador sempre gerencia tudo.",
  acima_do_teto: "O cargo desta pessoa não pode receber mais acesso neste recurso.",
};

type Db = ReturnType<typeof createAdminClient>;

async function membro(db: Db, org: string, userId: string): Promise<{ cargo: Cargo } | "erro" | null> {
  const { data, error } = await db
    .from("user_organizations")
    .select("role")
    .eq("organization_id", org)
    .eq("user_id", userId)
    .is("revoked_at", null)
    .not("accepted_at", "is", null)
    .maybeSingle();
  if (error) return "erro";
  const role = (data as { role?: string } | null)?.role;
  return ehCargo(role) ? { cargo: role } : null;
}

async function padraoDoCargo(db: Db, org: string, recurso: string, cargo: Cargo): Promise<Nivel | undefined> {
  const { data } = await db
    .from("permissoes_do_cargo")
    .select("nivel")
    .eq("organization_id", org)
    .eq("recurso", recurso)
    .eq("cargo", cargo)
    .maybeSingle();
  return ((data as { nivel?: Nivel } | null)?.nivel ?? undefined) as Nivel | undefined;
}

async function excecaoAtual(db: Db, org: string, userId: string, recurso: string): Promise<Nivel | undefined> {
  const { data } = await db
    .from("permissoes_da_pessoa")
    .select("nivel")
    .eq("organization_id", org)
    .eq("user_id", userId)
    .eq("recurso", recurso)
    .maybeSingle();
  return ((data as { nivel?: Nivel } | null)?.nivel ?? undefined) as Nivel | undefined;
}

const corpo = z
  .object({
    user_id: z.string().uuid(),
    recurso: z.string().min(1).max(200),
    nivel: z.enum(NIVEIS as unknown as [string, ...string[]]),
  })
  .strict();

export async function PUT(req: NextRequest) {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "permissoes" });
  if (!authz.ok) return authz.response;
  const parsed = corpo.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_error", "Confira a pessoa, o recurso e o nível.", 400, { requestId });
  const { user_id, recurso } = parsed.data;
  const nivel = parsed.data.nivel as Nivel;

  const db = createAdminClient();
  const org = authz.org.orgId;
  const m = await membro(db, org, user_id);
  if (m === "erro") return fail("internal_error", "Não foi possível ler o membro.", 500, { requestId });
  if (!m) return fail("not_found", "Membro ativo não encontrado.", 404, { requestId });
  const validacao = validarEscrita(recurso, m.cargo, nivel);
  if (!validacao.ok) return fail(validacao.codigo, MENSAGEM_DA_RECUSA[validacao.codigo], 422, { requestId });

  const r = recursoPorId(recurso)!;
  const padrao = await padraoDoCargo(db, org, recurso, m.cargo);
  const antes = nivelEfetivo(r, m.cargo, padrao, await excecaoAtual(db, org, user_id, recurso));
  const linha = linhaDaPessoa(recurso, m.cargo, padrao, nivel);
  const escrita =
    linha.acao === "apagar"
      ? await db.from("permissoes_da_pessoa").delete().eq("organization_id", org).eq("user_id", user_id).eq("recurso", recurso)
      : await db.from("permissoes_da_pessoa").upsert(
          { organization_id: org, user_id, recurso, nivel: linha.nivel, updated_by: authz.user.id, updated_at: new Date().toISOString() },
          { onConflict: "organization_id,user_id,recurso" },
        );
  if (escrita.error) return fail("internal_error", "Não foi possível salvar a exceção.", 500, { requestId });

  invalidarOrg(org);
  void audit({
    action: "team.permission_changed",
    organizationId: org,
    actorUserId: authz.user.id,
    resourceType: "permissao",
    resourceId: user_id, // uuid da pessoa; o recurso (texto) vai na metadata
    requestId,
    metadata: { alvo: "pessoa", user_id, cargo: m.cargo, recurso, antes, depois: nivel },
  });
  return ok({ user_id, recurso, nivel }, { requestId });
}

export async function DELETE(req: NextRequest) {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "permissoes" });
  if (!authz.ok) return authz.response;
  const userId = req.nextUrl.searchParams.get("user_id") ?? "";
  const recurso = req.nextUrl.searchParams.get("recurso") ?? "";
  if (!z.string().uuid().safeParse(userId).success || !recursoPorId(recurso))
    return fail("validation_error", "Confira a pessoa e o recurso.", 400, { requestId });

  const db = createAdminClient();
  const org = authz.org.orgId;
  const antes = await excecaoAtual(db, org, userId, recurso);
  const { error } = await db
    .from("permissoes_da_pessoa")
    .delete()
    .eq("organization_id", org)
    .eq("user_id", userId)
    .eq("recurso", recurso);
  if (error) return fail("internal_error", "Não foi possível tirar a exceção.", 500, { requestId });
  invalidarOrg(org);
  void audit({
    action: "team.permission_changed",
    organizationId: org,
    actorUserId: authz.user.id,
    resourceType: "permissao",
    resourceId: userId, // uuid da pessoa; o recurso (texto) vai na metadata
    requestId,
    metadata: { alvo: "pessoa", user_id: userId, recurso, antes: antes ?? null, depois: null },
  });
  return ok({ user_id: userId, recurso, removida: true }, { requestId });
}
