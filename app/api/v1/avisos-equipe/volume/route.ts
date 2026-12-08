/**
 * GET /api/v1/avisos-equipe/volume?data=YYYY-MM-DD&tz=America/Sao_Paulo
 *
 * Quantas mensagens agendadas da empresa já caem naquele dia: as que estão
 * marcadas para ele e as séries diárias que vão passar por ele. É o número que
 * o painel de risco do Novo aviso soma ao aviso em montagem (risco de bloqueio,
 * `lib/avisos-equipe/risco.ts`). Contagem aproximada, para avisar; não trava nada.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth/require-role";
import { ok, fail } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { instanteDeLocal } from "@/lib/agendamento-mensagem/recorrencia";

export const dynamic = "force-dynamic";

function fusoValido(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "avisos_equipe" });
  if (!auth.ok) return auth.response;

  const data = req.nextUrl.searchParams.get("data") ?? "";
  const tzPedido = req.nextUrl.searchParams.get("tz") ?? "America/Sao_Paulo";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  if (!m) return fail("validation_failed", "Data inválida.", 422, { requestId });
  const tz = fusoValido(tzPedido) ? tzPedido : "America/Sao_Paulo";

  const partes = { ano: +m[1]!, mes: +m[2]!, dia: +m[3]!, hora: 0, minuto: 0 };
  const inicio = instanteDeLocal(partes, tz);
  const fim = new Date(inicio.getTime() + 24 * 60 * 60 * 1000);

  const admin = createAdminClient();
  const orgId = auth.org.orgId;
  const [noDia, diarias] = await Promise.all([
    admin
      .from("mensagens_agendadas")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("status", "agendada")
      .gte("scheduled_at", inicio.toISOString())
      .lt("scheduled_at", fim.toISOString()),
    admin
      .from("mensagens_agendadas")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("status", "agendada")
      .eq("recorrencia", "diaria")
      .lt("scheduled_at", inicio.toISOString()),
  ]);
  if (noDia.error || diarias.error) return fail("internal_error", "Erro ao contar os agendamentos.", 500, { requestId });
  return ok({ no_dia: (noDia.count ?? 0) + (diarias.count ?? 0) }, { requestId });
}
