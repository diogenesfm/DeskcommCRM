/**
 * O manual do sistema dentro do CRM: a busca do topo (⌘K) e a leitura em Ajuda.
 *
 * É o mesmo texto que o conector do Claude lê (`crm_search_manual`): da instalação,
 * sem dado de cliente. A parte de administração da plataforma só aparece para quem
 * administra a plataforma, e o andamento das obras não é ajuda de uso.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

export const MINIMO_PARA_BUSCAR_NO_MANUAL = 3;
const LIMITE = 5;

export interface SecaoDoManual {
  secao: string;
  texto: string;
  ordem: number;
}
export interface AchadoNoManual {
  pagina: string;
  secao: string;
  ordem: number;
  trecho: string;
}

/** O nome da pasta do manual começa pelo número da parte: «8 Administração da plataforma». */
export function podeLerDoManual(arquivo: string, daPlataforma: boolean): boolean {
  if (arquivo === "Situação") return false;
  return daPlataforma || !arquivo.startsWith("8 ");
}

/** Texto corrido, sem marcação: `[[Página|nome]]`, negrito, listas, tabelas e títulos. */
export function semMarcacao(texto: string): string {
  return texto
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[-*>]|\d+\.|#{1,6})\s+/gm, "")
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, "")
    .replace(/[*_`|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** O pedaço do texto em volta da primeira palavra buscada. */
export function trechoDoManual(texto: string, busca: string, tamanho = 160): string {
  const limpo = semMarcacao(texto);
  const dobrado = termoSemAcento(limpo);
  const posicoes = termoSemAcento(busca).split(/\s+/).filter((p) => p.length > 2).map((p) => dobrado.indexOf(p)).filter((i) => i >= 0);
  const inicio = Math.max(0, Math.min(...(posicoes.length ? posicoes : [0])) - 40);
  const pedaco = limpo.slice(inicio, inicio + tamanho).trim();
  return `${inicio > 0 ? "…" : ""}${pedaco}${inicio + tamanho < limpo.length ? "…" : ""}`;
}

export async function buscarNoManual(admin: SupabaseClient, busca: string, daPlataforma: boolean): Promise<AchadoNoManual[]> {
  // A função devolve no máximo 10; pede-se tudo porque parte pode ser só da plataforma.
  const { data, error } = await admin.rpc("fn_buscar_no_manual", { p_busca: busca, p_limite: 10 });
  if (error) throw new Error(error.message);
  const achados = ((data ?? []) as { arquivo: string; pagina: string; secao: string; texto: string }[])
    .filter((l) => podeLerDoManual(l.arquivo, daPlataforma))
    .slice(0, LIMITE);
  if (achados.length === 0) return [];
  const { data: ordens, error: erroDaOrdem } = await admin
    .from("manual_do_sistema")
    .select("pagina, secao, ordem_secao")
    .in("pagina", [...new Set(achados.map((a) => a.pagina))])
    .limit(1000);
  if (erroDaOrdem) throw new Error(erroDaOrdem.message);
  const ordemDe = new Map((ordens ?? []).map((o) => [`${o.pagina}\n${o.secao}`, Number(o.ordem_secao)]));
  return achados.map((a) => ({
    pagina: a.pagina,
    secao: a.secao,
    ordem: ordemDe.get(`${a.pagina}\n${a.secao}`) ?? 0,
    trecho: trechoDoManual(a.texto, busca),
  }));
}

export async function lerPaginaDoManual(admin: SupabaseClient, pagina: string, daPlataforma: boolean): Promise<SecaoDoManual[]> {
  const { data, error } = await admin
    .from("manual_do_sistema")
    .select("arquivo, secao, texto, ordem_secao")
    .eq("pagina", pagina)
    .order("ordem_secao", { ascending: true })
    .limit(200);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { arquivo: string; secao: string; texto: string; ordem_secao: number }[])
    .filter((l) => podeLerDoManual(l.arquivo, daPlataforma))
    .map((l) => ({ secao: l.secao, texto: l.texto, ordem: l.ordem_secao }));
}
