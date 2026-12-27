/**
 * A porta das permissões dentro de `proxy.ts`: escolhe a empresa, lê as
 * permissões (só quando a rota pede) e devolve a recusa pronta, ou `null`.
 *
 * Empresa: só as empresas de que a pessoa é membro contam. A página lê o cookie
 * `active_org` e a rota pode ler a aba (`X-Org-Da-Aba`); quando os dois
 * existem e são da pessoa, os dois passam pela grade. Cookie ausente ou de
 * empresa alheia: a rota cai na primeira empresa da pessoa; aqui vale a MAIS
 * RESTRITA entre as empresas dela. Empresa alheia nunca abre a grade.
 *
 * Leitura com o cache curto do projeto (`lib/auth/cache-curto.ts`): a troca na
 * grade derruba a entrada da empresa neste processo (`invalidarOrg`); nos
 * outros, vale no máximo a janela de `JANELA_DAS_PERMISSOES_MS`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { comCacheCurto, etiquetaDeOrg, etiquetaDeUsuario } from "@/lib/auth/cache-curto";
import { HEADER_ORG_DA_ABA } from "@/lib/auth/org-da-aba";

import { lerMinhasPermissoes, type MinhasPermissoes } from "./ler";
import { decidirNaPorta, ehEscrita, type DecisaoDaPorta } from "./porta";
import { leituraDeCliente, recursoDaRota } from "./rotas";

export const CAMINHO_SEM_ACESSO = "/app/sem-acesso";
const COOKIE_DA_EMPRESA = "active_org";
export const JANELA_DAS_PERMISSOES_MS = 10_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A rota pede as permissões? (mapeada, e não é OPTIONS nem leitura compartilhada sem dado de cliente) */
export function portaPrecisaLer(pathname: string, method: string, serverAction: boolean): boolean {
  const alvo = recursoDaRota(pathname, method);
  if (!alvo) return false;
  const escrita = ehEscrita(method, serverAction);
  if (escrita === null) return false;
  return escrita || !alvo.compartilhada || leituraDeCliente(pathname) !== null;
}

/**
 * Rota pública do proxy (aceita sessão OU token de API) que, nesta requisição,
 * vem com a sessão do navegador e sem token: passa pela porta, na escrita e na
 * leitura ("tirar um recurso bloqueia tela e API"). Leitura de rota
 * compartilhada sem dado de cliente fica de fora (portaPrecisaLer). Com a sessão vencida, a leitura
 * segue pública como antes (proxy.ts).
 */
export function publicaMasComSessao(request: NextRequest, nomeDoCookie: string): boolean {
  if (request.headers.has("authorization")) return false;
  const serverAction = request.headers.has("next-action");
  if (!request.cookies.getAll().some((c) => c.name.startsWith(nomeDoCookie))) return false;
  return portaPrecisaLer(request.nextUrl.pathname, request.method, serverAction);
}

export async function empresasDaPessoa(supabase: SupabaseClient, userId: string): Promise<string[]> {
  return comCacheCurto<string[]>({
    chave: `permissoes:orgs:${userId}`,
    etiquetas: [etiquetaDeUsuario(userId)],
    ttlMs: JANELA_DAS_PERMISSOES_MS,
    carregar: () => lerEmpresasDaPessoa(supabase),
  });
}

/** A mesma lista sem o cache, para quando a resposta guardada não basta (`porta-da-aba.ts`). */
export async function lerEmpresasDaPessoa(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase.rpc("fn_user_org_ids");
  if (error) throw new Error(`fn_user_org_ids: ${error.message}`);
  return ((data ?? []) as unknown[])
    .map((x) => (typeof x === "string" ? x : String((x as Record<string, unknown>).fn_user_org_ids ?? "")))
    .filter((x) => UUID.test(x));
}

async function empresasDaRequisicao(request: NextRequest, supabase: SupabaseClient, userId: string): Promise<string[]> {
  const minhas = await empresasDaPessoa(supabase, userId);
  const daAba = request.headers.get(HEADER_ORG_DA_ABA)?.trim();
  const doCookie = request.cookies.get(COOKIE_DA_EMPRESA)?.value;
  const escolhidas = new Set<string>();
  if (daAba && minhas.includes(daAba)) escolhidas.add(daAba);
  if (doCookie && minhas.includes(doCookie)) escolhidas.add(doCookie);
  else for (const org of minhas) escolhidas.add(org);
  return [...escolhidas];
}

function lerComJanela(supabase: SupabaseClient, userId: string, org: string): Promise<MinhasPermissoes | null> {
  return comCacheCurto<MinhasPermissoes | null>({
    chave: `permissoes:${userId}:${org}`,
    etiquetas: [etiquetaDeUsuario(userId), etiquetaDeOrg(org)],
    ttlMs: JANELA_DAS_PERMISSOES_MS,
    carregar: () => lerMinhasPermissoes(supabase, org),
  });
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
    for (const org of await empresasDaRequisicao(request, supabase, userId)) {
      const p: MinhasPermissoes | null = await lerComJanela(supabase, userId, org);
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
