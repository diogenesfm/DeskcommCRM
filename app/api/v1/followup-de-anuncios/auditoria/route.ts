/**
 * GET  /api/v1/followup-de-anuncios/auditoria?semana=aaaa-mm-dd — as notas da
 *      semana (a mais recente, sem `semana`), as sugestões e as semanas que têm
 *      auditoria. Gestor e admin.
 * POST /api/v1/followup-de-anuncios/auditoria — "Auditar agora" (só admin).
 * Desenho: docs/specs/followup-de-anuncios.md, seção 3.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { requireRole } from "@/lib/auth/require-role";
import { env } from "@/lib/env";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { rodarAuditoria } from "@/lib/followup-de-anuncios/auditoria";
import { lerConfig } from "@/lib/followup-de-anuncios/config";
import { canalDoContato } from "@/lib/followup-de-anuncios/vocabulario";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const pedida = new URL(req.url).searchParams.get("semana");
  if (pedida && !/^\d{4}-\d{2}-\d{2}$/.test(pedida)) return fail("validation_failed", "Semana inválida.", 422, { requestId });

  const admin = createAdminClient();
  const org = auth.org.orgId;
  const [{ data: semanasA, error: e1 }, { data: semanasS, error: e2 }] = await Promise.all([
    admin.from("auditorias_de_atendimento").select("semana").eq("organization_id", org).order("semana", { ascending: false }).limit(500),
    admin.from("sugestoes_de_melhoria").select("semana").eq("organization_id", org).order("semana", { ascending: false }).limit(200),
  ]);
  if (e1 || e2) return fail("internal_error", "Erro ao ler a auditoria.", 500, { requestId });
  const semanas = [...new Set([...(semanasA ?? []), ...(semanasS ?? [])].map((s) => (s as { semana: string }).semana))].sort().reverse().slice(0, 26);
  const semana = pedida ?? semanas[0] ?? null;
  if (!semana) return ok({ semana: null, semanas: [], auditorias: [], sugestoes: [] }, { requestId });

  const [{ data: auditorias, error: e3 }, { data: sugestoes, error: e4 }] = await Promise.all([
    admin
      .from("auditorias_de_atendimento")
      .select(
        "id, conversation_id, contact_id, atendente_user_id, nota, nota_final, criterios, autor, playbook_versao, nota_revisada, motivo_da_revisao, revisada_em, primeira_resposta_segundos, achados, resumo, proxima_mensagem, created_at, contacts:contact_id(name, display_name, source, source_metadata), conversations:conversation_id(assigned_to_user_name)",
      )
      .eq("organization_id", org)
      .eq("semana", semana)
      .order("nota", { ascending: true })
      .limit(200),
    admin
      .from("sugestoes_de_melhoria")
      .select("id, titulo, texto, status, created_at")
      .eq("organization_id", org)
      .eq("semana", semana)
      .order("created_at", { ascending: true }),
  ]);
  if (e3 || e4) return fail("internal_error", "Erro ao ler a auditoria.", 500, { requestId });

  const brutas = (auditorias ?? []) as unknown as {
    id: string;
    conversation_id: string;
    contact_id: string | null;
    atendente_user_id: string | null;
    nota: number;
    nota_final: number | null;
    criterios: unknown;
    autor: "pessoa" | "agente" | "misto" | null;
    playbook_versao: number | null;
    nota_revisada: number | null;
    motivo_da_revisao: string | null;
    revisada_em: string | null;
    primeira_resposta_segundos: number | null;
    achados: unknown;
    resumo: string | null;
    proxima_mensagem: string | null;
    contacts: { name: string | null; display_name: string | null; source: string | null; source_metadata: unknown } | null;
    conversations: { assigned_to_user_name: string | null } | null;
  }[];
  const nomes = await nomesDosAtendentesCom(admin, org, brutas.map((a) => a.atendente_user_id));
  const linhas = brutas.map((a) => ({
    id: a.id,
    conversation_id: a.conversation_id,
    contact_id: a.contact_id,
    nome: nomeDoContato(a.contacts) ?? "Cliente",
    canal: canalDoContato(a.contacts?.source, a.contacts?.source_metadata),
    atendente: (a.atendente_user_id ? nomes.get(a.atendente_user_id) : null) ?? a.conversations?.assigned_to_user_name ?? null,
    atendente_user_id: a.atendente_user_id,
    nota: a.nota,
    // Auditoria antiga (antes da 9637) só tem a nota de 0 a 10.
    nota_final: a.nota_final ?? a.nota * 10,
    nota_revisada: a.nota_revisada,
    motivo_da_revisao: a.motivo_da_revisao,
    revisada_em: a.revisada_em,
    autor: a.autor,
    playbook_versao: a.playbook_versao,
    criterios: Array.isArray(a.criterios) ? a.criterios : [],
    primeira_resposta_segundos: a.primeira_resposta_segundos,
    achados: Array.isArray(a.achados) ? a.achados : [],
    resumo: a.resumo,
    proxima_mensagem: a.proxima_mensagem,
  }));
  return ok({ semana, semanas, auditorias: linhas, sugestoes: sugestoes ?? [] }, { requestId });
}

export async function POST(): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const admin = createAdminClient();
  try {
    const cfg = await lerConfig(admin, auth.org.orgId);
    const r = await rodarAuditoria(admin, cfg, { pool: getSkillsPool(), llm: llmEdgeConfigFromEnv(env) });
    void audit({
      action: "followup.auditoria_rodada",
      organizationId: auth.org.orgId,
      actorUserId: auth.user.id,
      resourceType: "followup_de_anuncios_config",
      resourceId: auth.org.orgId,
      requestId,
      metadata: { semana: r.semana, auditadas: r.auditadas, falhas: r.falhas, sugestoes: r.sugestoes },
    });
    if (r.auditadas === 0 && r.falhas > 0) {
      return fail(
        "ai_unavailable",
        "Não consegui falar com a IA agora. Confira o provedor do ponto \"Auditar o atendimento\" em IA › Provedores e o orçamento de IA.",
        502,
        { requestId },
      );
    }
    return ok(r, { requestId });
  } catch (err) {
    logger.error("[followup] auditoria falhou", { requestId, erro: err instanceof Error ? err.message : String(err) });
    return fail("internal_error", "A auditoria não terminou. Tente de novo em alguns minutos.", 500, { requestId });
  }
}
