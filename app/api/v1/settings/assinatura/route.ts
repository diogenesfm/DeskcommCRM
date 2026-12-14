/**
 * GET   /api/v1/settings/assinatura — a assinatura do emissor (#2066).
 * PATCH /api/v1/settings/assinatura — grava (manager+).
 *
 * A porta que faltava: sem ela, `organizations.settings.assinatura_mensagens`
 * só ligava por SQL. Mesma forma de `settings/campanhas`: merge NÃO destrutivo
 * do jsonb, preservando as demais chaves, e leitura que falhou PARA a gravação
 * (tratá-la como `{}` regravaria o settings inteiro só com esta chave).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { assinaturaEntradaSchema, configAssinatura } from "@/lib/messaging/assinatura";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function lerSettings(orgId: string) {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();
  if (error) return { error };
  return { settings: ((data as { settings?: Record<string, unknown> } | null)?.settings ?? {}) as Record<string, unknown> };
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "message_signature" });
  if (!authz.ok) return authz.response;

  const lido = await lerSettings(authz.org.orgId);
  if ("error" in lido) return fail("internal_error", lido.error?.message ?? "", 500, { requestId });
  const c = configAssinatura(lido.settings);
  return ok(
    {
      humanos: c.humanos,
      ia: c.ia,
      nome_ia: c.nomeIa,
      por_agente: c.porAgente,
      nome_alternativo: c.nomeAlternativo,
      nomes_alternativos: c.nomesAlternativos,
      duracao_min: c.duracaoMin,
      quem_troca: c.quemTroca,
      usuarios_que_trocam: c.usuariosQueTrocam,
    },
    { requestId },
  );
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "message_signature" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const parsed = assinaturaEntradaSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Dados inválidos."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const lido = await lerSettings(authz.org.orgId);
  if ("error" in lido) return fail("internal_error", lido.error?.message ?? "", 500, { requestId });
  // `por_agente` ausente (cliente anterior ao #3310) mantém o que está gravado.
  const gravada = configAssinatura(lido.settings);
  // Os nomes: a lista nova manda; sem ela, o campo antigo de um nome só (cliente
  // anterior a dez/2026); sem os dois, mantém o gravado. Vazio desliga.
  const d = parsed.data;
  const nomes =
    d.nomes_alternativos !== undefined
      ? configAssinatura({ assinatura_mensagens: { nomes_alternativos: d.nomes_alternativos } }).nomesAlternativos
      : d.nome_alternativo !== undefined
        ? d.nome_alternativo?.trim()
          ? [d.nome_alternativo.trim()]
          : []
        : gravada.nomesAlternativos;
  const nova = {
    humanos: d.humanos,
    ia: d.ia,
    nome_ia: d.nome_ia,
    por_agente: d.por_agente ?? gravada.porAgente,
    // `nome_alternativo` continua gravado (o primeiro da lista): uma versão
    // anterior do CRM, num retorno de versão, segue lendo a opção.
    nome_alternativo: nomes[0] ?? null,
    nomes_alternativos: nomes,
    duracao_min: d.duracao_min ?? gravada.duracaoMin,
    quem_troca: d.quem_troca ?? gravada.quemTroca,
    usuarios_que_trocam: d.usuarios_que_trocam ?? gravada.usuariosQueTrocam,
  };

  // Cliente admin: a RLS de `organizations` só deixa platform admin escrever.
  const { error } = await createAdminClient()
    .from("organizations")
    .update({ settings: { ...lido.settings, assinatura_mensagens: nova } })
    .eq("id", authz.org.orgId);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  void audit({
    action: "settings.message_signature_updated",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: nova,
  });

  return ok(nova, { requestId });
}
