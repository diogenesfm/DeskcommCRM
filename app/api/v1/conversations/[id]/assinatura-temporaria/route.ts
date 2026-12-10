/**
 * /api/v1/conversations/[id]/assinatura-temporaria — "Assinar como…" por 1 hora.
 *
 *  - GET: o que vale agora para quem chama nesta conversa (e se a opção existe).
 *  - POST: troca a assinatura para o nome alternativo da organização por 1 hora.
 *  - DELETE: volta ao nome padrão antes da hora.
 *
 * A conversa é lida pela SESSÃO (RLS): quem não enxerga a conversa recebe 404.
 * A escrita é do service role, e cada troca é auditada e fica no histórico que
 * o admin vê (`GET /api/v1/assinaturas-temporarias`).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { configAssinatura } from "@/lib/messaging/assinatura";
import {
  assinaturaTemporariaAtiva,
  encerrarAssinaturaTemporaria,
  iniciarAssinaturaTemporaria,
} from "@/lib/messaging/assinatura-temporaria";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

async function contexto(ctx: RouteCtx, requestId: string) {
  const authz = await requireRole("agent", { requestId, resource: "assinaturas_temporarias" });
  if (!authz.ok) return { resposta: authz.response as Response } as const;
  const { id } = await ctx.params;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const sessao = await createClient();
  const { data: conversa, error } = await sessao
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (error) return { resposta: fail("internal_error", t("Erro ao ler a conversa."), 500, { requestId }) } as const;
  if (!conversa) return { resposta: fail("not_found", t("Conversa não encontrada."), 404, { requestId }) } as const;
  const admin = createAdminClient();
  const { data: org } = await admin.from("organizations").select("settings").eq("id", authz.org.orgId).maybeSingle();
  const config = configAssinatura((org as { settings?: unknown } | null)?.settings);
  return { authz, id, t, admin, config } as const;
}

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const c = await contexto(ctx, requestId);
  if ("resposta" in c) return c.resposta as Response;
  const ativa = c.config.nomeAlternativo
    ? await assinaturaTemporariaAtiva(c.admin, {
        organizationId: c.authz.org.orgId,
        conversationId: c.id,
        userId: c.authz.user.id,
      })
    : null;
  return ok(
    {
      disponivel: Boolean(c.config.nomeAlternativo),
      assinatura_ligada: c.config.humanos,
      nome_alternativo: c.config.nomeAlternativo,
      ativa,
    },
    { requestId },
  );
}

export async function POST(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const c = await contexto(ctx, requestId);
  if ("resposta" in c) return c.resposta as Response;
  const nome = c.config.nomeAlternativo;
  if (!nome) {
    return fail("state_conflict", c.t("A organização não configurou um nome alternativo."), 409, { requestId });
  }
  try {
    const ativa = await iniciarAssinaturaTemporaria(c.admin, {
      organizationId: c.authz.org.orgId,
      conversationId: c.id,
      userId: c.authz.user.id,
      nome,
    });
    void audit({
      action: "message_signature.temporary_started",
      organizationId: c.authz.org.orgId,
      actorUserId: c.authz.user.id,
      resourceType: "conversation",
      resourceId: c.id,
      requestId,
      metadata: { nome, expira_em: ativa.expira_em, assinatura_temporaria_id: ativa.id },
    });
    return ok({ ativa }, { requestId });
  } catch {
    return fail("internal_error", c.t("Não consegui trocar o nome."), 500, { requestId });
  }
}

export async function DELETE(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const c = await contexto(ctx, requestId);
  if ("resposta" in c) return c.resposta as Response;
  try {
    const encerradas = await encerrarAssinaturaTemporaria(c.admin, {
      organizationId: c.authz.org.orgId,
      conversationId: c.id,
      userId: c.authz.user.id,
    });
    if (encerradas > 0) {
      void audit({
        action: "message_signature.temporary_ended",
        organizationId: c.authz.org.orgId,
        actorUserId: c.authz.user.id,
        resourceType: "conversation",
        resourceId: c.id,
        requestId,
        metadata: { encerradas },
      });
    }
    return ok({ ativa: null }, { requestId });
  } catch {
    return fail("internal_error", c.t("Não consegui voltar ao nome padrão."), 500, { requestId });
  }
}
