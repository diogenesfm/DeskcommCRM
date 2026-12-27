/**
 * As regras da busca em mensagens (docs/specs/busca-em-mensagens.md), sem I/O:
 * a rota, a lista e a busca da conversa leem daqui.
 */
import { PISO_DA_BUSCA, palavrasDaBusca, termoSemAcento } from "@/lib/inbox/termo-de-busca";

export interface MensagemEncontrada {
  id: string;
  conversation_id: string;
  sent_at: string;
  direction: "inbound" | "outbound";
  body: string;
  /** Nome do contato ou do grupo; `null` quando não há nome nem número. */
  contato: string | null;
}

export interface ResultadoDaBusca {
  itens: MensagemEncontrada[];
  /** Há mais ocorrências do que as devolvidas. */
  tem_mais: boolean;
}

export const LIMITE_NA_LISTA = 30;
export const LIMITE_NA_CONVERSA = 200;

export function valeBuscarMensagens(bruto: string): boolean {
  return palavrasDaBusca(bruto).some((p) => p.length >= PISO_DA_BUSCA);
}

/** `%`, `_` e `\` digitados são texto, não curinga. */
const padrao = (palavra: string) => `%${palavra.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Os argumentos de `fn_mensagens_da_busca`, ou `null` quando não vale ir ao banco. */
export function padroesDaBusca(bruto: string): { principal: string; padroes: string[] } | null {
  if (!valeBuscarMensagens(bruto)) return null;
  const palavras = palavrasDaBusca(bruto);
  const maior = palavras.reduce((a, b) => (b.length > a.length ? b : a));
  return { principal: padrao(maior), padroes: palavras.map(padrao) };
}

const ANTES = 30;
const TAMANHO = 120;

/** O pedaço do texto em volta da primeira palavra achada, com a palavra separada para destacar. */
export function trechoDaMensagem(texto: string, termo: string): { antes: string; achado: string; depois: string } {
  const limpo = texto.replace(/\s+/g, " ").trim();
  // Tirar o acento pode mudar o tamanho (ß vira ss): o mapa devolve a posição original.
  let normal = "";
  const origem: number[] = [];
  let i = 0;
  for (const letra of limpo) {
    const n = termoSemAcento(letra);
    for (let k = 0; k < n.length; k += 1) origem.push(i);
    normal += n;
    i += letra.length;
  }
  let inicio = -1;
  let fim = -1;
  for (const palavra of palavrasDaBusca(termo)) {
    const onde = normal.indexOf(palavra);
    if (onde < 0 || (inicio >= 0 && origem[onde]! >= inicio)) continue;
    inicio = origem[onde]!;
    fim = origem[onde + palavra.length] ?? limpo.length;
  }
  if (inicio < 0) return { antes: limpo.slice(0, TAMANHO), achado: "", depois: "" };
  const de = Math.max(0, inicio - ANTES);
  const ate = Math.max(fim, de + TAMANHO);
  return {
    antes: (de > 0 ? "…" : "") + limpo.slice(de, inicio),
    achado: limpo.slice(inicio, fim),
    depois: limpo.slice(fim, ate) + (ate < limpo.length ? "…" : ""),
  };
}
