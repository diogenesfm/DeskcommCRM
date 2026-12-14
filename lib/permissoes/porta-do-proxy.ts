/**
 * A porta das permissões dentro de `proxy.ts`: escolhe a empresa, lê as
 * permissões (só quando a rota pede) e devolve a recusa pronta, ou `null`.
 *
 * Empresa: a da aba (`X-Org-Da-Aba`), senão o cookie `active_org`. Sem nenhum
 * dos dois a rota usa a primeira empresa da pessoa; aqui vale a MAIS RESTRITA
 * entre as empresas dela, para nunca abrir por falta de cookie.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { HEADER_ORG_DA_ABA } from "@/lib/auth/org-da-aba";

import { lerMinhasPermissoes, type MinhasPermissoes } from "./ler";
import { decidirNaPorta, ehEscrita, type DecisaoDaPorta } from "./porta";
import { recursoDaRota } from "./rotas";

export const CAMINHO_SEM_ACESSO = "/app/sem-acesso";
const COOKIE_DA_EMPRESA = "active_org";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A rota pede as permissões? (mapeada, e não é leitura de rota compartilhada nem OPTIONS) */
export function portaPrecisaLer(pathname: string, method: string, serverAction: boolean): boolean {
  const alvo = recursoDaRota(pathname, method);
  if (!alvo) return false;
  const escrita = ehEscrita(method, serverAction);
  if (escrita === null) return false;
  return !(alvo.compartilhada && !escrita);
}

/**
 * Rota pública do proxy (aceita sessão OU token de API) que, nesta requisição,
 * vem com a sessão do navegador e sem token, para escrever: passa pela porta.
 */
export function publicaMasComSessao(request: NextRequest, nomeDoCookie: string): boolean {
  if (request.headers.has("authorization")) return false;
  const serverAction = request.headers.has("next-action");
  if (!ehEscrita(request.method, serverAction)) return false;
  if (!request.cookies.getAll().some((c) => c.name.startsWith(nomeDoCookie))) return false;
  return portaPrecisaLer(request.nextUrl.pathname, request.method, serverAction);
}

async function empresasDaRequisicao(request: NextRequest, supabase: SupabaseClient): Promise<string[]> {
  const daAba = request.headers.get(HEADER_ORG_DA_ABA)?.trim();
  if (daAba && UUID.test(daAba)) return [daAba];
  const doCookie = request.cookies.get(COOKIE_DA_EMPRESA)?.value;
  if (doCookie && UUID.test(doCookie)) return [doCookie];
  const { data, error } = await supabase.rpc("fn_user_org_ids");
  if (error) throw new Error(`fn_user_org_ids: ${error.message}`);
  return ((data ?? []) as unknown[]).map((x) => (typeof x === "string" ? x : String((x as Record<string, unknown>).fn_user_org_ids ?? ""))).filter((x) => UUID.test(x));
}

function recusa(request: NextRequest, d: Exclude<DecisaoDaPorta, { passa: true }>, requestId: string): NextResponse {
  const { pathname } = request.nextUrl;
  const pagina = !pathname.startsWith("/api/") && request.method === "GET" && !request.headers.has("next-action");
  if (pagina) {
    const destino = new URL(CAMINHO_SEM_ACESSO, request.url);
    destino.searchParams.set("motivo", d.codigo);
    return NextResponse.redirect(destino);
  }
  return new NextResponse(JSON.stringify({ error: { code: d.codigo, message: d.mensagem } }), {
    status: d.status,
    headers: { "content-type": "application/json", "x-request-id": requestId },
  });
}

export async function portaDasPermissoes(
  request: NextRequest,
  supabase: SupabaseClient,
  userId: string,
  requestId: string,
): Promise<NextResponse | null> {
  const { pathname } = request.nextUrl;
  const serverAction = request.headers.has("next-action");
  if (!portaPrecisaLer(pathname, request.method, serverAction)) return null;

  let decisao: DecisaoDaPorta = { passa: true };
  let orgDaRecusa: string | null = null;
  try {
    for (const org of await empresasDaRequisicao(request, supabase)) {
      const p: MinhasPermissoes | null = await lerMinhasPermissoes(supabase, org);
      const d = decidirNaPorta({ pathname, method: request.method, serverAction, permissoes: p });
      if (!d.passa) {
        decisao = d;
        orgDaRecusa = org;
        break;
      }
    }
  } catch {
    decisao = decidirNaPorta({ pathname, method: request.method, serverAction, permissoes: "erro" });
  }
  if (decisao.passa) return null;

  if (decisao.status === 403) {
    void audit({
      action: "authz.denied",
      actorUserId: userId,
      organizationId: orgDaRecusa,
      resourceType: recursoDaRota(pathname, request.method)?.recurso.id ?? null,
      requestId,
      metadata: { reason: decisao.codigo, via: "permissoes", method: request.method },
    });
  }
  return recusa(request, decisao, requestId);
}
