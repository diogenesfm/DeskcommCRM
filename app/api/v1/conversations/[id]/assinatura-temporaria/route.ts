/**
 * /api/v1/conversations/[id]/assinatura-temporaria — "Assinar como…".
 *
 *  - GET: o que vale agora para quem chama nesta conversa, os nomes que pode
 *    usar e se a opção existe para ELA (`podeTrocarDeNome`).
 *  - POST `{ nome }`: troca a assinatura para um dos nomes alternativos da
 *    organização pelos minutos de `duracao_min`. Sem `nome`, só vale quando há
 *    um nome único.
 *  - DELETE: volta ao nome padrão antes da hora.
 *
 * A conversa é lida pela SESSÃO (RLS): quem não enxerga a conversa recebe 404.
 * A escrita é do service role, e cada troca é auditada e fica no histórico que
 * o admin vê (`GET /api/v1/assinaturas-temporarias`).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { configAssinatura, podeTrocarDeNome } from "@/lib/messaging/assinatura";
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
  const pode = podeTrocarDeNome(config, { userId: authz.user.id, papel: authz.org.role });
  return { authz, id, t, admin, config, pode } as const;
}

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const c = await contexto(ctx, requestId);
  if ("resposta" in c) return c.resposta as Response;
  const disponivel = c.config.nomesAlternativos.length > 0 && c.pode;
  // A troca já começada continua aparecendo (e podendo ser desfeita) mesmo que
  // a pessoa tenha perdido a permissão depois: o selo não pode mentir.
  const ativa = c.config.nomesAlternativos.length > 0
    ? await assinaturaTemporariaAtiva(c.admin, {
        organizationId: c.authz.org.orgId,
        conversationId: c.id,
        userId: c.authz.user.id,
      })
    : null;
  return ok(
    {
      disponivel,
      assinatura_ligada: c.config.humanos,
      nome_alternativo: disponivel ? c.config.nomeAlternativo : null,
      nomes_alternativos: disponivel ? c.config.nomesAlternativos : [],
      duracao_min: c.config.duracaoMin,
      ativa,
    },
    { requestId },
  );
}

const corpoDoPost = z.object({ nome: z.string().trim().min(1).max(120).optional() }).strict();

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const c = await contexto(ctx, requestId);
  if ("resposta" in c) return c.resposta as Response;
  const nomes = c.config.nomesAlternativos;
  if (nomes.length === 0) {
    return fail("state_conflict", c.t("A organização não configurou um nome alternativo."), 409, { requestId });
  }
  if (!c.pode) {
    return fail("forbidden", c.t("Você não tem permissão para assinar com outro nome."), 403, { requestId });
  }
  const corpo = corpoDoPost.safeParse(await req.json().catch(() => ({})));
  if (!corpo.success) return fail("validation_failed", c.t("Dados inválidos."), 422, { requestId });
  // O nome tem de ser um dos cadastrados, comparado sem diferença de maiúsculas;
  // grava-se a forma cadastrada. Sem nome, só quando a escolha é única.
  const pedido = corpo.data.nome?.toLocaleLowerCase("pt-BR");
  const nome =
    pedido === undefined
      ? nomes.length === 1
        ? nomes[0]
        : undefined
      : nomes.find((n) => n.toLocaleLowerCase("pt-BR") === pedido);
  if (!nome) {
    return fail("validation_failed", c.t("Escolha um dos nomes cadastrados."), 422, { requestId });
  }
  try {
    const ativa = await iniciarAssinaturaTemporaria(c.admin, {
      organizationId: c.authz.org.orgId,
      conversationId: c.id,
      userId: c.authz.user.id,
      nome,
      duracaoMin: c.config.duracaoMin,
    });
    void audit({
      action: "message_signature.temporary_started",
      organizationId: c.authz.org.orgId,
      actorUserId: c.authz.user.id,
      resourceType: "conversation",
      resourceId: c.id,
      requestId,
      metadata: { nome, duracao_min: c.config.duracaoMin, expira_em: ativa.expira_em, assinatura_temporaria_id: ativa.id },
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
