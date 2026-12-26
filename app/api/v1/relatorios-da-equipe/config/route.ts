/**
 * GET /api/v1/relatorios-da-equipe/config — a configuração da checagem e os grupos que a empresa tem.
 * PUT /api/v1/relatorios-da-equipe/config — grava grupos, horário, dias e telefone do resumo.
 *
 * Só admin. O grupo precisa ser uma conversa de GRUPO da própria organização;
 * quem salva passa a ser quem "assina" o resumo agendado (precisa continuar na
 * empresa, a mesma regra das mensagens agendadas).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { createAdminClient } from "@/lib/supabase/admin";
import { fusoValido } from "@/lib/tempo/fusos";
import { telefoneDaEquipe } from "@/lib/avisos-equipe/equipe";

export const dynamic = "force-dynamic";

const configSchema = z.object({
  ativo: z.boolean(),
  grupos: z.array(z.uuid()).max(10),
  horario: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  dias: z.array(z.number().int().min(1).max(7)).max(7),
  tz: z.string().min(1).max(64).refine(fusoValido, "Fuso inválido.").default("America/Sao_Paulo"),
  telefone_do_resumo: z.string().trim().max(32).nullable().optional(),
  /** Hora do lembrete a quem ainda não mandou. `null` = sem lembrete; ausente = não muda. */
  lembrete_horario: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
});

async function gruposDaEmpresa(orgId: string) {
  const { data } = await createAdminClient()
    .from("conversations")
    .select("id, contact:contact_id(name, display_name)")
    .eq("organization_id", orgId)
    .eq("is_group", true)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(100);
  return ((data ?? []) as unknown as { id: string; contact: { name: string | null; display_name: string | null } | null }[]).map((g) => ({
    id: g.id,
    nome: nomeDoContato(g.contact) ?? "Grupo",
  }));
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "relatorios_da_equipe" });
  if (!auth.ok) return auth.response;
  const { data, error } = await createAdminClient()
    .from("relatorios_da_equipe_config")
    .select("ativo, grupos, horario, dias, tz, telefone_do_resumo, ultima_checagem, lembrete_horario")
    .eq("organization_id", auth.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "Erro ao ler a configuração.", 500, { requestId });
  return ok(
    {
      config: data ?? { ativo: false, grupos: [], horario: "20:30", dias: [1, 2, 3, 4, 5], tz: "America/Sao_Paulo", telefone_do_resumo: null, ultima_checagem: null, lembrete_horario: null },
      grupos: await gruposDaEmpresa(auth.org.orgId),
    },
    { requestId },
  );
}

export async function PUT(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "relatorios_da_equipe" });
  if (!auth.ok) return auth.response;
  const parsed = configSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Confira a configuração.", 422, { requestId });
  const v = parsed.data;
  if (v.lembrete_horario && v.lembrete_horario >= v.horario) {
    return fail("validation_failed", "O lembrete precisa ser antes da checagem.", 422, { requestId });
  }
  let telefone: string | null = null;
  if (v.telefone_do_resumo) {
    telefone = telefoneDaEquipe(v.telefone_do_resumo);
    if (!telefone) return fail("validation_failed", "Telefone do resumo inválido.", 422, { requestId });
  }
  const conhecidos = new Set((await gruposDaEmpresa(auth.org.orgId)).map((g) => g.id));
  if (v.grupos.some((g) => !conhecidos.has(g))) {
    return fail("validation_failed", "Escolha grupos desta empresa.", 422, { requestId });
  }

  const { error } = await createAdminClient()
    .from("relatorios_da_equipe_config")
    .upsert(
      {
        organization_id: auth.org.orgId,
        ativo: v.ativo,
        grupos: v.grupos,
        horario: v.horario,
        dias: [...new Set(v.dias)].sort(),
        tz: v.tz,
        telefone_do_resumo: telefone,
        ...(v.lembrete_horario === undefined ? {} : { lembrete_horario: v.lembrete_horario }),
        configurado_por: auth.user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id" },
    );
  if (error) return fail("internal_error", "Não consegui salvar a configuração.", 500, { requestId });

  void audit({
    action: "relatorios_da_equipe.config_updated",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    resourceType: "relatorios_da_equipe_config",
    resourceId: auth.org.orgId,
    requestId,
    metadata: { ativo: v.ativo, grupos: v.grupos.length, horario: v.horario },
  });
  return ok({ salvo: true }, { requestId });
}
