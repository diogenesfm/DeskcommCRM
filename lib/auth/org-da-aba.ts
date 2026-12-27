/**
 * ABA NUMA ORGANIZAÇÃO, SESSÃO (COOKIE) EM OUTRA — o vocabulário comum das duas
 * metades da #2335.
 *
 * O cookie `active_org` é UM por sessão do navegador: vale para todas as abas.
 * A organização que a aba acha que tem, porém, vem das props do layout e fica
 * fixa durante a vida do documento. Trocar pelo seletor faz
 * `window.location.assign` e recarrega SÓ aquela aba — as demais seguem com a
 * organização antiga enquanto o servidor já responde pela nova.
 *
 * Metade 1 (LEITURA): `hooks/auth/InterfaceRefresh.tsx` vê
 * `organization_id` divergente e AVISA em vez de recarregar sozinho — trocar o
 * documento sem o usuário pedir apaga formulário em edição (#2313).
 * Metade 2 (ESCRITA): o servidor recusa a mutação com `CODIGO_ORG_DIVERGENTE`
 * quando a organização que a aba declarou diverge do cookie
 * (`lib/auth/require-role.ts`).
 *
 * ─── Transporte — escolha declarada na PR da #2335 ──────────────────────────
 * - Rotas `/api/v1/**`: o `apiClient` carimba `X-Org-Da-Aba` nas mutações e
 *   `requireRole` valida. As leituras de detalhe e histórico da Inbox também
 *   enviam o header explicitamente (#4508). O 409 dessas rotas usa o mesmo aviso.
 * - Todo o resto que grava (importação, envio de arquivo, `fetch` escrito na
 *   mão e server actions): `instalarCarimboDaAba` põe o mesmo header no `fetch`
 *   do navegador, e `portaDaAba` (`lib/auth/porta-da-aba.ts`), no `proxy.ts`,
 *   recusa a divergência antes de qualquer rota ou ação. O `requireRole`
 *   continua conferindo por conta própria.
 */
import { ApiErrorCodes } from "@/lib/api/errors";
import type { Idioma } from "@/lib/i18n/idiomas";

/** Header enviado pelo `apiClient` em toda mutação. */
export const HEADER_ORG_DA_ABA = "X-Org-Da-Aba";

/** Código próprio da recusa — a tela o traduz no MESMO aviso da metade 1. */
export const CODIGO_ORG_DIVERGENTE = ApiErrorCodes.org_divergente;

/** Id do toast: leitura e escrita compartilham uma janela só na tela. */
export const ID_DO_AVISO_ORG_DIVERGENTE = "org-divergente";

/** O que esta aba acha que é — registrado pelo `AuthProvider` nas props. */
export interface OrgDaAba {
  orgId: string;
  nome: string | null;
  idioma: Idioma | null;
}

/**
 * Estado por DOCUMENTO (uma aba): é exatamente o que o cookie não guarda —
 * duas abas do mesmo navegador têm este valor DIFERENTE enquanto o
 * `active_org` é o mesmo para as duas.
 */
let orgDaAbaAtual: OrgDaAba | null = null;

export function definirOrgDaAba(org: OrgDaAba | null): void {
  orgDaAbaAtual = org;
}

export function orgDaAba(): OrgDaAba | null {
  return orgDaAbaAtual;
}

/** Sair e trocar de empresa têm de funcionar também na aba que ficou para trás. */
let carimboSuspenso = 0;

export async function semCarimboDaAba<T>(acao: () => Promise<T>): Promise<T> {
  carimboSuspenso += 1;
  try {
    return await acao();
  } finally {
    carimboSuspenso -= 1;
  }
}

/**
 * A tela de extensões declara a empresa neste header, e a rota confere
 * (`requireExtensionOrganization`) com um código próprio, que faz a tela se
 * recarregar sozinha. O carimbo por cima responderia antes dela.
 */
const HEADER_COM_CONFERENCIA_PROPRIA = "X-Expected-Organization-Id";

const SEM_ESCRITA = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Os headers com o carimbo desta aba, ou `null` quando a requisição não é uma
 * gravação do próprio CRM (outro endereço, leitura, aba sem empresa).
 */
export function headersComCarimbo(entrada: RequestInfo | URL, init: RequestInit | undefined, origem: string): Headers | null {
  if (!orgDaAbaAtual || carimboSuspenso > 0) return null;
  const pedido = typeof Request !== "undefined" && entrada instanceof Request ? entrada : null;
  const metodo = (init?.method ?? pedido?.method ?? "GET").toUpperCase();
  if (SEM_ESCRITA.has(metodo)) return null;
  let url: URL;
  try {
    url = new URL(pedido ? pedido.url : String(entrada), origem);
  } catch {
    return null;
  }
  if (url.origin !== new URL(origem).origin) return null;
  const headers = new Headers(init?.headers ?? pedido?.headers);
  if (!url.pathname.startsWith("/api/v1/") && !headers.has("next-action")) return null;
  if (headers.has(HEADER_COM_CONFERENCIA_PROPRIA)) return null;
  if (!headers.has(HEADER_ORG_DA_ABA)) headers.set(HEADER_ORG_DA_ABA, orgDaAbaAtual.orgId);
  return headers;
}

let instalado = false;

/** Uma vez por documento. `aoDivergir` recebe o nome da empresa da sessão quando o servidor recusa. */
export function instalarCarimboDaAba(aoDivergir: (daSessao: string | null) => void): void {
  if (instalado || typeof window === "undefined") return;
  instalado = true;
  const original = window.fetch.bind(window);
  window.fetch = async (entrada, init) => {
    const headers = headersComCarimbo(entrada, init, window.location.origin);
    if (!headers) return original(entrada, init);
    const resposta = await original(entrada, { ...init, headers });
    if (resposta.status === 409) {
      const corpo = (await resposta.clone().json().catch(() => null)) as {
        error?: { code?: string; details?: { organization_name?: string } };
      } | null;
      if (corpo?.error?.code === CODIGO_ORG_DIVERGENTE) aoDivergir(corpo.error.details?.organization_name ?? null);
    }
    return resposta;
  };
}
