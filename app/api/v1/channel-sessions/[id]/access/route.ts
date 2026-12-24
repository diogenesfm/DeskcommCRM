/**
 * QUEM ACESSA ESTA CONEXÃO — permissão por canal e canal privado.
 *
 * `GET` devolve o estado (aberta, restrita ou privada) e a lista de regras;
 * `PUT` grava as duas coisas de uma vez pela `fn_definir_acesso_ao_canal` (a
 * única porta de escrita, que confere admin no banco). Só admin, nas duas.
 * Desenho em docs/specs/permissao-por-canal.md.
 *
 * A gravação vai pelo cliente da SESSÃO, não pelo de service role: a função do
 * banco decide pelo `auth.uid()` (quem marca a conexão como privada entra na
 * lista), e sem sessão ela recusaria.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

const regraSchema = z
  .object({
    user_id: z.uuid().optional(),
    sector_id: z.uuid().optional(),
    can_view: z.boolean().default(true),
    can_reply: z.boolean().default(false),
    can_export: z.boolean().default(false),
  })
  .refine((r) => (r.user_id === undefined) !== (r.sector_id === undefined), {
    message: "Cada regra é de uma pessoa ou de um setor.",
  });

const acessoAoCanalSchema = z.object({
  is_private: z.boolean(),
  /** Leitura das integrações na conexão privada; ausente = não muda. */
  integracoes_leem: z.boolean().optional(),
  /** Envio das integrações pela conexão privada; exige a leitura. Ausente = não muda. */
  integracoes_enviam: z.boolean().optional(),
  regras: z.array(regraSchema).max(500),
});

const ERROS_DO_BANCO: Record<string, { status: number; mensagem: string }> = {
  acesso_ao_canal_proibido: { status: 403, mensagem: "Só o administrador define quem acessa a conexão." },
  acesso_ao_canal_canal_inexistente: { status: 404, mensagem: "Conexão não encontrada." },
  acesso_ao_canal_pessoa_de_fora: { status: 422, mensagem: "Uma das pessoas não faz parte da equipe." },
  acesso_ao_canal_setor_de_fora: { status: 422, mensagem: "Um dos setores não é desta organização." },
  acesso_ao_canal_regra_sem_alvo: { status: 422, mensagem: "Cada regra é de uma pessoa ou de um setor." },
  acesso_ao_canal_regras_demais: { status: 422, mensagem: "São no máximo 500 regras por conexão." },
};

export async function GET(_req: NextRequest, { params }: Context): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: "leitura" });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "Conexão inválida.", 422, { requestId });

  const db = await createClient();
  const { data: canal, error: erroDoCanal } = await db
    .from("channel_sessions")
    .select("id, is_private, integracoes_leem, integracoes_enviam")
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (erroDoCanal) return fail("internal_error", "Não foi possível carregar a conexão.", 500, { requestId });
  if (!canal) return fail("not_found", "Conexão não encontrada.", 404, { requestId });

  const { data: regras, error } = await db
    .from("channel_session_access")
    .select("user_id, sector_id, can_view, can_reply, can_export")
    .eq("organization_id", auth.org.orgId)
    .eq("channel_session_id", id)
    .order("created_at", { ascending: true });
  if (error) return fail("internal_error", "Não foi possível carregar quem acessa a conexão.", 500, { requestId });

  const lista = regras ?? [];
  const estado = canal.is_private ? "privada" : lista.length > 0 ? "restrita" : "aberta";
  return ok(
    {
      estado,
      is_private: canal.is_private,
      integracoes_leem: canal.integracoes_leem,
      integracoes_enviam: canal.integracoes_enviam,
      regras: lista,
    },
    { requestId },
  );
}

export async function PUT(req: NextRequest, { params }: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: true });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "Conexão inválida.", 422, { requestId });

  const parsed = acessoAoCanalSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Confira a lista: cada regra é de uma pessoa ou de um setor.", 422, { requestId });
  }

  const db = await createClient();
  const { data, error } = await db.rpc("fn_definir_acesso_ao_canal", {
    p_org: auth.org.orgId,
    p_canal: id,
    p_privado: parsed.data.is_private,
    p_regras: parsed.data.regras,
  });
  if (error) {
    const conhecido = Object.entries(ERROS_DO_BANCO).find(([codigo]) => error.message?.includes(codigo));
    if (conhecido) return fail(conhecido[0], conhecido[1].mensagem, conhecido[1].status, { requestId });
    return fail("internal_error", "Não foi possível salvar quem acessa a conexão. Verifique se o banco está atualizado.", 500, { requestId });
  }

  // Só vale na privada: ao deixar de ser privada a liberação cai, para não
  // voltar sozinha se um dia a conexão for marcada de novo.
  const integracoesLeem = parsed.data.is_private ? parsed.data.integracoes_leem : false;
  // Enviar exige ler: sem a leitura, o envio cai junto.
  const integracoesEnviam = integracoesLeem === false ? false : parsed.data.integracoes_enviam;
  const liberacoes = {
    ...(integracoesLeem === undefined ? {} : { integracoes_leem: integracoesLeem }),
    ...(integracoesEnviam === undefined ? {} : { integracoes_enviam: integracoesEnviam }),
  };
  if (Object.keys(liberacoes).length > 0) {
    const { data: gravada, error: erroDaLeitura } = await db
      .from("channel_sessions")
      .update(liberacoes)
      .eq("organization_id", auth.org.orgId)
      .eq("id", id)
      .select("id");
    if (erroDaLeitura || !gravada?.length) {
      return fail("internal_error", "Quem acessa foi salvo, mas a liberação das integrações não. Tente de novo.", 500, { requestId });
    }
  }

  void audit({
    action: "channel.access_updated",
    actorUserId: auth.user.id,
    organizationId: auth.org.orgId,
    resourceType: "channel_session",
    resourceId: id,
    requestId,
    metadata: {
      is_private: parsed.data.is_private,
      ...liberacoes,
      regras: parsed.data.regras.map((r) => ({
        alvo: r.user_id ? "pessoa" : "setor",
        id: r.user_id ?? r.sector_id,
        ver: r.can_view,
        responder: r.can_reply,
        exportar: r.can_export,
      })),
    },
  });
  return ok(data, { requestId });
}
