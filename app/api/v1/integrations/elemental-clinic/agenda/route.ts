import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * `/api/v1/integrations/elemental-clinic/agenda` — a ponte de agenda com o
 * Elemental Clinic. Contrato: `docs/specs/integracao-elemental-clinic-agenda.md`.
 *
 *   GET ?parte=catalogo          tipos de atendimento e pessoas, para o de-para
 *   GET ?desde=…&depois_de=…     compromissos alterados desde o cursor
 *   GET ?ids=a,b                 releitura de compromissos conhecidos
 *   POST {acao: marcar|alterar|cancelar}
 *   POST {acao: ocupar}          bloqueios de uma pessoa num período
 *
 * Só token `dsk_…` com o escopo `agenda:sync`; a organização sai da linha do
 * token. A sessão de navegador é recusada: a tela tem as rotas dela, com as
 * regras de grade que esta ponte dispensa.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ESCOPO_AGENDA_ESPELHO } from "@/lib/api/escopos-do-token";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { chaveDaRequisicao } from "@/lib/api/idempotency";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";

import { gravarBloqueios, ocuparSchema } from "./_bloqueios";
import { gravar, gravarSchema, lerCatalogo, lerMudancas, lerMudancasSchema } from "./_handler";

export const dynamic = "force-dynamic";

const TAMANHO_MAXIMO_DO_CORPO = 16 * 1024;
/** Só para `ocupar`, que leva um mês inteiro de faixas de uma pessoa. */
const TAMANHO_MAXIMO_DOS_BLOQUEIOS = 64 * 1024;

type Autenticado = Extract<Awaited<ReturnType<typeof resolveAuthDual>>, { ok: true }>;

async function autenticar(
  req: NextRequest,
  requestId: string,
): Promise<{ authz: Autenticado; ctx: HandlerCtx } | { recusa: Response }> {
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "agenda",
    role: "agent",
    scope: ESCOPO_AGENDA_ESPELHO,
  });
  if (!authz.ok) return { recusa: authz.response };
  // `api_token` e mais nada: agente de IA e módulo não marcam fora da grade.
  const ehTokenDeApi = authz.via === "token" && authz.actor.type === "api_token";
  if (!ehTokenDeApi) {
    return {
      recusa: fail("forbidden", "Esta rota é só para a integração. Use a tela da Agenda.", 403, { requestId }),
    };
  }
  const fechada = await funcaoFechada("agenda_da_clinica", authz.organizationId, requestId);
  if (fechada) return { recusa: fechada };
  return {
    authz,
    ctx: {
      organization_id: authz.organizationId,
      actor: authz.actor,
      requestId,
      apiTokenId: authz.apiTokenId,
      escoposDoToken: authz.scopes,
    },
  };
}

function traduzirErro(err: unknown, requestId: string): Response {
  if (err instanceof ApiError) {
    return fail(err.code, err.message, err.status, { details: err.details, requestId });
  }
  throw err;
}

const ehOcupar = (corpo: unknown): boolean => (corpo as { acao?: unknown } | null)?.acao === "ocupar";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const entrada = await autenticar(req, requestId);
  if ("recusa" in entrada) return entrada.recusa;
  const { authz, ctx } = entrada;
  // Balde próprio: a leitura periódica não come a cota da escrita.
  const teto = await tetoDeEscritaDoToken(authz, "agenda_elemental_leitura", requestId);
  if (teto) return teto;

  const params = Object.fromEntries(req.nextUrl.searchParams);
  try {
    if (params.parte === "catalogo") return ok(await lerCatalogo(authz.supabase, ctx), { requestId });
    const lido = lerMudancasSchema.safeParse(params);
    if (!lido.success) {
      return fail("validation_failed", "Parâmetros inválidos.", 422, {
        details: lido.error.flatten(),
        requestId,
      });
    }
    return ok(await lerMudancas(authz.supabase, ctx, lido.data), { requestId });
  } catch (err) {
    return traduzirErro(err, requestId);
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const entrada = await autenticar(req, requestId);
  if ("recusa" in entrada) return entrada.recusa;
  const { authz, ctx } = entrada;
  const teto = await tetoDeEscritaDoToken(authz, "agenda_elemental", requestId);
  if (teto) return teto;

  let corpo: unknown;
  try {
    const texto = await req.text();
    const limite = /"acao"\s*:\s*"ocupar"/.test(texto) ? TAMANHO_MAXIMO_DOS_BLOQUEIOS : TAMANHO_MAXIMO_DO_CORPO;
    if (texto.length > limite) {
      return fail("payload_too_large", "Corpo grande demais.", 413, { requestId });
    }
    corpo = JSON.parse(texto);
  } catch {
    return fail("invalid_json", "JSON inválido.", 400, { requestId });
  }
  if (ehOcupar(corpo)) {
    const pedido = ocuparSchema.safeParse(corpo);
    if (!pedido.success) {
      return fail("validation_failed", "Corpo inválido.", 422, { details: pedido.error.flatten(), requestId });
    }
    try {
      return ok(await gravarBloqueios(authz.supabase, ctx, pedido.data), { requestId });
    } catch (err) {
      return traduzirErro(err, requestId);
    }
  }
  const lido = gravarSchema.safeParse(corpo);
  if (!lido.success) {
    return fail("validation_failed", "Corpo inválido.", 422, {
      details: lido.error.flatten(),
      requestId,
    });
  }

  const chave = chaveDaRequisicao(req);
  if (chave !== null && !z.string().uuid().safeParse(chave).success) {
    return fail("validation_failed", "Idempotency-Key precisa ser um UUID.", 422, { requestId });
  }
  try {
    const r = await gravar(authz.supabase, { ...ctx, ...(chave ? { idempotencyKey: chave } : {}) }, lido.data);
    return ok(r, { requestId, status: lido.data.acao === "marcar" && !r.ja_existia ? 201 : 200 });
  } catch (err) {
    return traduzirErro(err, requestId);
  }
}
