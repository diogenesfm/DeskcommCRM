/**
 * GET  /api/v1/followup-de-anuncios/playbook — o playbook ativo, as versões e o
 *      modelo para começar. Gestor e admin (a mesma régua da tela Follow-up).
 * POST /api/v1/followup-de-anuncios/playbook — salva uma versão nova; as
 *      anteriores ficam como estavam. Gestor e admin.
 * Desenho: docs/specs/followup-de-anuncios.md, seção 3.1 (migration 9637).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { traduzir } from "@/lib/i18n/dicionario";
import { recusaPorOutraEmpresa } from "@/lib/empresa/recusa";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { LIMITE_DO_PLAYBOOK, MODELO_DO_PLAYBOOK } from "@/lib/followup-de-anuncios/playbook";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ conteudo: z.string().trim().min(1).max(LIMITE_DO_PLAYBOOK) });

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("playbooks_de_venda")
    .select("versao, conteudo, criado_por, created_at")
    .eq("organization_id", auth.org.orgId)
    .order("versao", { ascending: false })
    .limit(30);
  if (error) return fail("internal_error", "Erro ao ler o playbook.", 500, { requestId });
  const linhas = (data ?? []) as { versao: number; conteudo: string; criado_por: string | null; created_at: string }[];
  const nomes = await nomesDosAtendentesCom(admin, auth.org.orgId, linhas.map((l) => l.criado_por));
  return ok(
    {
      ativo: linhas[0] ? { versao: linhas[0].versao, conteudo: linhas[0].conteudo } : null,
      versoes: linhas.map((l) => ({
        versao: l.versao,
        conteudo: l.conteudo,
        criado_por: l.criado_por ? (nomes.get(l.criado_por) ?? null) : null,
        created_at: l.created_at,
      })),
      modelo: MODELO_DO_PLAYBOOK,
      limite: LIMITE_DO_PLAYBOOK,
    },
    { requestId },
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "followup_de_anuncios" });
  if (!auth.ok) return auth.response;
  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", `O playbook precisa ter texto, com até ${LIMITE_DO_PLAYBOOK.toLocaleString("pt-BR")} caracteres.`, 422, {
      requestId,
    });
  }
  const admin = createAdminClient();
  const org = auth.org.orgId;

  // Duas pessoas salvando juntas disputam o mesmo número: a segunda tenta o próximo.
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const { data: ultima, error: erroLeitura } = await admin
      .from("playbooks_de_venda")
      .select("versao, conteudo")
      .eq("organization_id", org)
      .order("versao", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (erroLeitura) return fail("internal_error", "Erro ao ler o playbook.", 500, { requestId });
    const anterior = ultima as { versao: number; conteudo: string } | null;
    if (anterior && anterior.conteudo === parsed.data.conteudo) {
      return ok({ versao: anterior.versao, sem_mudanca: true }, { requestId });
    }
    const versao = (anterior?.versao ?? 0) + 1;
    const { data: salvo, error } = await admin
      .from("playbooks_de_venda")
      .insert({ organization_id: org, versao, conteudo: parsed.data.conteudo, criado_por: auth.user.id })
      .select("id")
      .single();
    if (error?.code === "23505") continue;
    const deOutraEmpresa = recusaPorOutraEmpresa(error, (x) => traduzir(x, auth.user.idioma), requestId);
    if (deOutraEmpresa) return deOutraEmpresa;
    if (error) return fail("internal_error", "Não consegui salvar o playbook.", 500, { requestId });
    void audit({
      action: "followup.playbook_salvo",
      organizationId: org,
      actorUserId: auth.user.id,
      resourceType: "playbooks_de_venda",
      resourceId: (salvo as { id: string } | null)?.id ?? null,
      requestId,
      metadata: { versao, caracteres: parsed.data.conteudo.length },
    });
    return ok({ versao, sem_mudanca: false }, { requestId });
  }
  return fail("conflict", "Outra pessoa salvou o playbook agora. Recarregue e tente de novo.", 409, { requestId });
}
