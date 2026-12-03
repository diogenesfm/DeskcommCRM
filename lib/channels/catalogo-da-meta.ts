/**
 * O catálogo do Gerenciador de Comércio da Meta como FONTE do catálogo do CRM
 * (migration 9519). É o mesmo catálogo que aparece no WhatsApp Business.
 *
 * ─── Por que entra pelo feed, e não por um caminho novo ─────────────────────
 *
 * O catálogo do CRM já sabe sincronizar a partir de uma fonte (`feed.ts`): casa
 * pelo `id_externo`, cria, atualiza, desativa o que saiu e baixa as fotos. Esta
 * leitura só TRADUZ a API da Meta para os registros que o feed já entende
 * (`id_externo`, `nome`, `descricao`, `preco`, `fotos`, `quantidade`) e devolve
 * o JSON. Planejamento, aplicação, cron e tela são os de sempre.
 *
 * ─── O token ────────────────────────────────────────────────────────────────
 *
 * Vai no cabeçalho `Authorization`, nunca na URL (URL vai para log). Host e
 * versão são os da instalação (`graphBaseUrl`); a paginação só segue
 * `paging.next` do mesmo host.
 *
 * ─── Catálogo vazio NÃO é sucesso ───────────────────────────────────────────
 *
 * Feed vazio desativa o catálogo inteiro (`planejarRodada`). Um token sem
 * permissão às vezes devolve lista vazia em vez de erro; então vazio é recusa.
 */
import type { LeituraDoFeedRemoto } from "@/lib/catalogo/feed-remoto";
import { graphBaseUrl, graphHost } from "@/lib/channels/meta/graph-base";
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";

const CAMPOS = "id,retailer_id,name,description,price,image_url,additional_image_urls,inventory,availability";
const POR_PAGINA = 100;
const MAXIMO_DE_PAGINAS = 30;
const PRAZO_MS = 60_000;

/** O endereço que a fonte guarda (sem token): identifica o catálogo na tela. */
export function urlDoCatalogoDaMeta(catalogId: string): string {
  return `${graphBaseUrl()}/${catalogId}/products`;
}

export function idDeCatalogoValido(id: string): boolean {
  return /^[0-9]{5,30}$/.test(id);
}

/** "R$ 1.234,56", "$10.00", "120.00 BRL" → "1.234,56" / "10.00" / "120.00". */
export function precoDaMeta(bruto: unknown): string | null {
  if (typeof bruto === "number" && Number.isFinite(bruto)) return bruto.toFixed(2);
  if (typeof bruto !== "string") return null;
  const so = bruto.replace(/[^\d.,]/g, "");
  return /\d/.test(so) ? so : null;
}

/** Um item da Graph API → registro do feed. `null` quando falta id ou nome. */
export function registroDoItem(item: unknown): Record<string, unknown> | null {
  if (!item || typeof item !== "object") return null;
  const o = item as Record<string, unknown>;
  const id = typeof o.retailer_id === "string" && o.retailer_id.trim() ? o.retailer_id.trim()
    : typeof o.id === "string" ? o.id : null;
  const nome = typeof o.name === "string" ? o.name.trim() : "";
  if (!id || !nome) return null;
  const fotos: string[] = [];
  if (typeof o.image_url === "string" && /^https:\/\//.test(o.image_url)) fotos.push(o.image_url);
  if (Array.isArray(o.additional_image_urls)) {
    for (const u of o.additional_image_urls) if (typeof u === "string" && /^https:\/\//.test(u)) fotos.push(u);
  }
  const registro: Record<string, unknown> = { id_externo: id, nome };
  const preco = precoDaMeta(o.price);
  if (preco) registro.preco = preco;
  if (typeof o.description === "string" && o.description.trim()) registro.descricao = o.description.trim();
  if (fotos.length > 0) registro.fotos = fotos;
  if (typeof o.inventory === "number" && Number.isFinite(o.inventory)) registro.quantidade = o.inventory;
  return registro;
}

/**
 * Lê o catálogo inteiro (todas as páginas, até o teto) e devolve o JSON no
 * formato do feed. Nunca lança: quem chama decide o que fazer com a recusa.
 */
export async function buscarCatalogoDaMeta(
  catalogId: string,
  token: string,
  opcoes: { fetch?: typeof fetch } = {},
): Promise<LeituraDoFeedRemoto> {
  if (!idDeCatalogoValido(catalogId)) return { ok: false, motivo: "o ID do catálogo deve ter só números" };
  const buscar = opcoes.fetch ?? fetch;
  const prazo = AbortSignal.timeout(PRAZO_MS);
  const registros: Record<string, unknown>[] = [];
  let destino: string | null =
    `${urlDoCatalogoDaMeta(catalogId)}?fields=${encodeURIComponent(CAMPOS)}&limit=${POR_PAGINA}`;
  for (let pagina = 0; destino && pagina < MAXIMO_DE_PAGINAS; pagina += 1) {
    if (new URL(destino).host !== new URL(graphHost()).host) return { ok: false, motivo: "a Meta indicou uma página fora da Graph API" };
    let resposta: Response;
    try {
      resposta = await buscar(destino, {
        signal: prazo,
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        redirect: "error",
      });
    } catch (erro) {
      const detalhe = erro instanceof Error ? erro.message : String(erro);
      return { ok: false, motivo: `não foi possível falar com a Meta (${detalhe.slice(0, 120)})` };
    }
    const corpo = (await resposta.json().catch(() => null)) as
      | { data?: unknown; paging?: { next?: unknown }; error?: { message?: unknown; code?: unknown } }
      | null;
    if (!resposta.ok || !corpo || corpo.error) {
      const codigo = typeof corpo?.error?.code === "number" ? corpo.error.code : resposta.status;
      // 190 = token inválido ou expirado; 100/803 = catálogo não existe para este token.
      if (codigo === 190 || resposta.status === 401) return { ok: false, motivo: "a Meta recusou o token (inválido ou expirado)" };
      if (codigo === 100 || codigo === 803 || resposta.status === 404) {
        return { ok: false, motivo: "a Meta não encontrou este catálogo com este token" };
      }
      return { ok: false, motivo: `a Meta respondeu ${resposta.status}` };
    }
    if (!Array.isArray(corpo.data)) return { ok: false, motivo: "a Meta devolveu uma resposta inesperada" };
    for (const item of corpo.data) {
      const r = registroDoItem(item);
      if (r) registros.push(r);
    }
    destino = typeof corpo.paging?.next === "string" ? corpo.paging.next : null;
  }
  if (destino) return { ok: false, motivo: "o catálogo passa do limite de páginas lidas de uma vez" };
  if (registros.length === 0) return { ok: false, motivo: "o catálogo da Meta veio vazio" };
  return { ok: true, texto: JSON.stringify(registros) };
}

/** As colunas da fonte que a leitura da Meta usa (`catalog_feed_sources`, 9519). */
export interface FonteDaMeta {
  meta_catalog_id: string | null;
  meta_token_cifrado: unknown;
  meta_token_iv: unknown;
  meta_token_tag: unknown;
}

/** Decifra o token da fonte e lê o catálogo. Nunca lança. */
export async function lerFonteDaMeta(fonte: FonteDaMeta): Promise<LeituraDoFeedRemoto> {
  if (!fonte.meta_catalog_id || !fonte.meta_token_cifrado || !fonte.meta_token_iv || !fonte.meta_token_tag) {
    return { ok: false, motivo: "a fonte da Meta está incompleta — salve o ID e o token de novo" };
  }
  let token: string;
  try {
    token = decryptKey({
      ciphertext: byteaToBuffer(fonte.meta_token_cifrado),
      iv: byteaToBuffer(fonte.meta_token_iv),
      tag: byteaToBuffer(fonte.meta_token_tag),
    });
  } catch {
    return { ok: false, motivo: "não foi possível abrir o token guardado — salve o token de novo" };
  }
  return buscarCatalogoDaMeta(fonte.meta_catalog_id, token);
}
