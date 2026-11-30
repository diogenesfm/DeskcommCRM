import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * A foto do usuário — enviar do computador ou do celular, e remover.
 *
 * Desenho em `docs/specs/foto-do-usuario.md`. A ordem segue a do logo
 * (`app/api/v1/marca/logo/route.ts`), que é onde a segurança mora:
 *
 *  1. sessão (a pessoa só troca a PRÓPRIA foto; o dono vem da sessão, nunca do corpo);
 *  2. limite de trocas por pessoa;
 *  3. tamanho, antes de ler os bytes;
 *  4. SVG recusado com o motivo dito, e o tipo decidido pelos BYTES;
 *  5. antivírus (falha fechada: sem exame, sem gravação);
 *  6. sobe → grava o ponteiro → só então apaga a anterior, e só se ela estiver
 *     no prefixo da própria pessoa (o `user_metadata` é escrito por ela mesma,
 *     então o caminho antigo não é confiável).
 */
import type { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { audit } from "@/lib/audit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { orgAtivaDaApi } from "@/lib/auth/require-role";
import { loadAuthUser } from "@/lib/auth/server";
import { extensaoDe, farejarTipo, pareceSvg } from "@/lib/branding/logo-arquivo";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { logger } from "@/lib/logger";
import {
  BUCKET_DE_FOTOS,
  caminhoNovoDaFoto,
  fotoEhDoUsuario,
  TAMANHO_MAXIMO_DA_FOTO,
  urlPublicaDaFoto,
} from "@/lib/perfil/foto";
import { recusaDoAntivirus } from "@/lib/seguranca/recusa-de-arquivo";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const TETO_POR_USUARIO = 10;
const JANELA_SEGUNDOS = 300;

const MENSAGEM_DO_TAMANHO = "A foto precisa ter até 256 KB.";

type Sessao = {
  readonly userId: string;
  readonly orgId: string | null;
  readonly caminhoAnterior: string | null;
};

/** A sessão de quem pede, ou a recusa pronta (sem login, empresa suspensa, senha provisória). */
async function abrirSessao(requestId: string): Promise<Sessao | { readonly recusa: Response }> {
  const user = await loadAuthUser();
  if (!user) return { recusa: fail("unauthenticated", "Faça login.", 401, { requestId }) };
  const ativa = await orgAtivaDaApi(user, requestId);
  if (!ativa.ok) return { recusa: ativa.response };
  const { data } = await (await createClient()).auth.getUser();
  const meta = (data.user?.user_metadata ?? {}) as { avatar_path?: unknown };
  const caminhoAnterior = typeof meta.avatar_path === "string" ? meta.avatar_path : null;
  return { userId: user.id, orgId: ativa.org?.orgId ?? null, caminhoAnterior };
}

async function limiteEstourado(userId: string): Promise<boolean> {
  const limite = await checkRateLimit(`foto-do-usuario:${userId}`, TETO_POR_USUARIO, JANELA_SEGUNDOS);
  return !limite.allowed;
}

/** Grava o ponteiro na sessão da própria pessoa. `null` remove. */
async function gravarPonteiro(userId: string, caminho: string | null): Promise<boolean> {
  const url = caminho ? urlPublicaDaFoto(caminho) : null;
  const { error } = await (await createClient()).auth.updateUser({
    data: { avatar_path: caminho, avatar_url: url },
  });
  invalidarUsuario(userId);
  if (error) {
    logger.error("[me/foto] gravação do ponteiro falhou", { detalhe: error.message });
    return false;
  }
  return true;
}

/** Apaga a foto anterior — só se for desta pessoa. Nunca falha a requisição. */
async function apagarAnterior(userId: string, anterior: string | null): Promise<void> {
  if (!anterior) return;
  if (!fotoEhDoUsuario(anterior, userId)) {
    logger.warn("[me/foto] não apaguei a foto anterior: fora do prefixo da pessoa", {
      caminho_recusado: anterior,
    });
    return;
  }
  const { error } = await createAdminClient().storage.from(BUCKET_DE_FOTOS).remove([anterior]);
  if (error) logger.warn("[me/foto] foto anterior ficou órfã", { detalhe: error.message });
}

async function registrar(req: NextRequest, sessao: Sessao, requestId: string, definida: boolean) {
  await audit({
    action: "profile.updated",
    actorUserId: sessao.userId,
    organizationId: sessao.orgId,
    resourceType: "user",
    resourceId: sessao.userId,
    requestId,
    ip: ipDoCliente(req.headers),
    userAgent: req.headers.get("user-agent") ?? null,
    metadata: { fields_changed: ["avatar_path"], foto_definida: definida },
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  const sessao = await abrirSessao(requestId);
  if ("recusa" in sessao) return sessao.recusa;

  if (await limiteEstourado(sessao.userId)) {
    return fail("rate_limited", "Muitas trocas de foto seguidas. Tente em alguns minutos.", 429, {
      requestId,
      headers: { "Retry-After": String(JANELA_SEGUNDOS) },
    });
  }

  const corpo = await lerCorpoComTeto(req, TAMANHO_MAXIMO_DA_FOTO + 64 * 1024, {
    requestId,
    acimaDoTeto: MENSAGEM_DO_TAMANHO,
  });
  if (!corpo.ok) return corpo.response;
  const form = await corpo.corpo.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return fail("validation_failed", "Campo 'file' (multipart) obrigatório.", 422, { requestId });
  }
  if (file.size > TAMANHO_MAXIMO_DA_FOTO) {
    return fail("payload_too_large", MENSAGEM_DO_TAMANHO, 413, { requestId });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (pareceSvg(bytes)) {
    return fail("unsupported_media_type", "SVG não é aceito como foto. Envie PNG ou JPG.", 415, { requestId });
  }
  const tipo = farejarTipo(bytes);
  if (!tipo) {
    return fail("unsupported_media_type", "A foto precisa ser PNG ou JPG.", 415, {
      requestId,
      details: { content_type_declarado: file.type || null },
    });
  }

  const recusa = await recusaDoAntivirus(bytes, { nome: file.name, requestId, origem: "me.foto" });
  if (recusa) return recusa;

  const caminho = caminhoNovoDaFoto(sessao.userId, extensaoDe(tipo));
  const { error: erroUp } = await createAdminClient()
    .storage.from(BUCKET_DE_FOTOS)
    .upload(caminho, bytes, { contentType: tipo, upsert: false });
  if (erroUp) {
    logger.error("[me/foto] upload falhou", { detalhe: erroUp.message, requestId });
    return fail("internal_error", "Erro ao enviar a foto.", 500, { requestId });
  }

  if (!(await gravarPonteiro(sessao.userId, caminho))) {
    void createAdminClient().storage.from(BUCKET_DE_FOTOS).remove([caminho]);
    return fail("internal_error", "A foto não foi gravada.", 500, { requestId });
  }

  await apagarAnterior(sessao.userId, sessao.caminhoAnterior);
  await registrar(req, sessao, requestId, true);

  return ok({ avatar_path: caminho, avatar_url: urlPublicaDaFoto(caminho) }, { requestId });
}

/** Remove a foto: apaga o ponteiro primeiro, o arquivo depois. */
export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  const sessao = await abrirSessao(requestId);
  if ("recusa" in sessao) return sessao.recusa;

  if (await limiteEstourado(sessao.userId)) {
    return fail("rate_limited", "Muitas trocas de foto seguidas. Tente em alguns minutos.", 429, {
      requestId,
      headers: { "Retry-After": String(JANELA_SEGUNDOS) },
    });
  }

  if (!(await gravarPonteiro(sessao.userId, null))) {
    return fail("internal_error", "A foto não foi removida.", 500, { requestId });
  }
  await apagarAnterior(sessao.userId, sessao.caminhoAnterior);
  await registrar(req, sessao, requestId, false);

  return ok({ avatar_path: null, avatar_url: null }, { requestId });
}
