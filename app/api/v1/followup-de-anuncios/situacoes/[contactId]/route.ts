/**
 * PUT /api/v1/followup-de-anuncios/situacoes/{contactId} — marca a situação do
 * contato à mão (docs/specs/followup-de-anuncios.md, seção 2). A marcação feita
 * por pessoa vale sempre, e a leitura automática não passa por cima dela.
 *
 * Gestor e admin. O contato precisa ser da organização da sessão. Com "mover no
 * funil" ligado, Agendou, Fechou e Não fechou vão ao negócio aberto do contato.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { CANONICAL_LOST_REASONS } from "@/lib/schemas/leads";
import { createAdminClient } from "@/lib/supabase/admin";
import { lerConfig } from "@/lib/followup-de-anuncios/config";
import { gravarSituacao } from "@/lib/followup-de-anuncios/situacao";
import { SITUACOES } from "@/lib/followup-de-anuncios/vocabulario";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({
  situacao: z.enum(SITUACOES),
  valor_cents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  consulta_em: z.iso.datetime({ offset: true }).nullable().optional(),
  motivo_da_perda: z.enum(CANONICAL_LOST_REASONS).nullable().optional(),
});

export async function PUT(req: NextRequest, ctx: { params: Promise<{ contactId: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;

  const { contactId } = await ctx.params;
  if (!z.uuid().safeParse(contactId).success) return fail("validation_failed", "Contato inválido.", 422, { requestId });
  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Confira a situação e o valor.", 422, { requestId });
  const v = parsed.data;

  const admin = createAdminClient();
  const { data: contato, error } = await admin
    .from("contacts")
    .select("id")
    .eq("id", contactId)
    .eq("organization_id", auth.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "Erro ao ler o contato.", 500, { requestId });
  if (!contato) return fail("not_found", "Contato não encontrado.", 404, { requestId });

  let cfg;
  try {
    cfg = await lerConfig(admin, auth.org.orgId);
  } catch {
    return fail("internal_error", "Erro ao ler a configuração.", 500, { requestId });
  }
  const r = await gravarSituacao(admin, {
    organizationId: auth.org.orgId,
    contactId,
    situacao: v.situacao,
    origem: "pessoa",
    userId: auth.user.id,
    valorCents: v.valor_cents ?? null,
    consultaEm: v.consulta_em ? new Date(v.consulta_em) : null,
    motivoDaPerda: v.motivo_da_perda ?? null,
    requestId,
    moverNoFunil: cfg.mover_no_funil,
  });
  if (!r.gravou) return fail("internal_error", "Não consegui salvar a situação.", 500, { requestId });

  void audit({
    action: "followup.situacao_marcada",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    resourceType: "contact",
    resourceId: contactId,
    requestId,
    metadata: { situacao: v.situacao, com_valor: Boolean(v.valor_cents), funil: r.funil },
  });
  return ok({ salvo: true, funil: r.funil }, { requestId });
}
