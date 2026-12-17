import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * O LOGO DO CANAL — enviar e remover (docs/specs/cor-e-logo-do-canal.md).
 *
 * A ordem é a da foto do usuário (`app/api/v1/me/foto/route.ts`), que é onde a
 * segurança mora:
 *
 *  1. papel: só administrador, e sempre dentro da empresa de quem pede;
 *  2. limite de trocas por pessoa;
 *  3. tamanho, antes de ler os bytes;
 *  4. SVG recusado com o motivo dito, e o tipo decidido pelos BYTES;
 *  5. antivírus (falha fechada: sem exame, sem gravação);
 *  6. sobe → grava o ponteiro → só então apaga o anterior, e só se ele estiver
 *     no prefixo deste canal desta empresa.
 */
import type { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { audit } from "@/lib/audit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { requireRole } from "@/lib/auth/require-role";
import { extensaoDe, farejarTipo, pareceSvg } from "@/lib/branding/logo-arquivo";
import {
  BUCKET_DE_LOGOS_DO_CANAL,
  caminhoNovoDoLogoDoCanal,
  logoEhDoCanal,
  TAMANHO_MAXIMO_DO_LOGO_DO_CANAL,
  urlDoLogoDoCanal,
} from "@/lib/channels/aparencia";
import { logger } from "@/lib/logger";
import { recusaDoAntivirus } from "@/lib/seguranca/recusa-de-arquivo";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

const TETO_POR_USUARIO = 10;
const JANELA_SEGUNDOS = 300;
const MENSAGEM_DO_TAMANHO = "O logo precisa ter até 256 KB.";

type Acesso = {
  readonly requestId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly canalId: string;
  readonly caminhoAnterior: string | null;
};

/** Papel, canal válido, limite e o logo atual — ou a recusa pronta. */
async function abrir(params: Context["params"]): Promise<Acesso | { readonly recusa: Response }> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!auth.ok) return { recusa: auth.response };

  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return { recusa: fail("validation_failed", "Canal inválido.", 422, { requestId }) };

  const limite = await checkRateLimit(`logo-do-canal:${auth.user.id}`, TETO_POR_USUARIO, JANELA_SEGUNDOS);
  if (!limite.allowed) {
    return {
      recusa: fail("rate_limited", "Muitas trocas de logo seguidas. Tente em alguns minutos.", 429, {
        requestId,
        headers: { "Retry-After": String(JANELA_SEGUNDOS) },
      }),
    };
  }

  const { data, error } = await createAdminClient()
    .from("channel_sessions")
    .select("logo_caminho")
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .is("archived_at", null)
    .maybeSingle();
  if (error) return { recusa: fail("internal_error", "Não foi possível ler o canal.", 500, { requestId }) };
  if (!data) return { recusa: fail("not_found", "Canal não encontrado.", 404, { requestId }) };

  return {
    requestId,
    userId: auth.user.id,
    orgId: auth.org.orgId,
    canalId: id,
    caminhoAnterior: (data as { logo_caminho: string | null }).logo_caminho ?? null,
  };
}

/** Grava o ponteiro, sempre dentro da empresa. `null` remove. */
async function gravarPonteiro(acesso: Acesso, caminho: string | null): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("channel_sessions")
    .update({ logo_caminho: caminho })
    .eq("organization_id", acesso.orgId)
    .eq("id", acesso.canalId)
    .is("archived_at", null)
    .select("id")
    .maybeSingle();
  if (error || !data) {
    logger.error("[canal/logo] gravação do ponteiro falhou", {
      detalhe: error?.message ?? "canal sumiu",
      requestId: acesso.requestId,
    });
    return false;
  }
  return true;
}

/** Apaga o logo anterior — só se for deste canal. Nunca falha a requisição. */
async function apagarAnterior(acesso: Acesso): Promise<void> {
  const anterior = acesso.caminhoAnterior;
  if (!anterior) return;
  if (!logoEhDoCanal(anterior, acesso.orgId, acesso.canalId)) {
    logger.warn("[canal/logo] não apaguei o logo anterior: fora do prefixo do canal", {
      caminho_recusado: anterior,
    });
    return;
  }
  const { error } = await createAdminClient().storage.from(BUCKET_DE_LOGOS_DO_CANAL).remove([anterior]);
  if (error) logger.warn("[canal/logo] logo anterior ficou órfão", { detalhe: error.message });
}

function registrar(acesso: Acesso, definido: boolean): void {
  void audit({
    action: "channel.appearance_updated",
    actorUserId: acesso.userId,
    organizationId: acesso.orgId,
    resourceType: "channel_session",
    resourceId: acesso.canalId,
    requestId: acesso.requestId,
    metadata: { campo: "logo", logo_definido: definido },
  });
}

export async function POST(req: NextRequest, { params }: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const acesso = await abrir(params);
  if ("recusa" in acesso) return acesso.recusa;
  const { requestId } = acesso;

  const corpo = await lerCorpoComTeto(req, TAMANHO_MAXIMO_DO_LOGO_DO_CANAL + 64 * 1024, {
    requestId,
    acimaDoTeto: MENSAGEM_DO_TAMANHO,
  });
  if (!corpo.ok) return corpo.response;
  const form = await corpo.corpo.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return fail("validation_failed", "Campo 'file' (multipart) obrigatório.", 422, { requestId });
  }
  if (file.size > TAMANHO_MAXIMO_DO_LOGO_DO_CANAL) {
    return fail("payload_too_large", MENSAGEM_DO_TAMANHO, 413, { requestId });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (pareceSvg(bytes)) {
    return fail("unsupported_media_type", "SVG não é aceito como logo. Envie PNG ou JPG.", 415, { requestId });
  }
  const tipo = farejarTipo(bytes);
  if (!tipo) {
    return fail("unsupported_media_type", "O logo precisa ser PNG ou JPG.", 415, {
      requestId,
      details: { content_type_declarado: file.type || null },
    });
  }

  const recusa = await recusaDoAntivirus(bytes, {
    nome: file.name,
    requestId,
    origem: "canal.logo",
    organizationId: acesso.orgId,
  });
  if (recusa) return recusa;

  const caminho = caminhoNovoDoLogoDoCanal(acesso.orgId, acesso.canalId, extensaoDe(tipo));
  const { error: erroUp } = await createAdminClient()
    .storage.from(BUCKET_DE_LOGOS_DO_CANAL)
    .upload(caminho, bytes, { contentType: tipo, upsert: false });
  if (erroUp) {
    logger.error("[canal/logo] upload falhou", { detalhe: erroUp.message, requestId });
    return fail("internal_error", "Erro ao enviar o logo.", 500, { requestId });
  }

  if (!(await gravarPonteiro(acesso, caminho))) {
    void createAdminClient().storage.from(BUCKET_DE_LOGOS_DO_CANAL).remove([caminho]);
    return fail("internal_error", "O logo não foi gravado.", 500, { requestId });
  }

  await apagarAnterior(acesso);
  registrar(acesso, true);

  return ok({ logo_caminho: caminho, logo_url: urlDoLogoDoCanal(caminho) }, { requestId });
}

/** Remove o logo: limpa o ponteiro primeiro, o arquivo depois. */
export async function DELETE(_req: NextRequest, { params }: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const acesso = await abrir(params);
  if ("recusa" in acesso) return acesso.recusa;

  if (!(await gravarPonteiro(acesso, null))) {
    return fail("internal_error", "O logo não foi removido.", 500, { requestId: acesso.requestId });
  }
  await apagarAnterior(acesso);
  registrar(acesso, false);

  return ok({ logo_caminho: null, logo_url: null }, { requestId: acesso.requestId });
}
