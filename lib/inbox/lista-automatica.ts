/**
 * LISTA QUE CONTINUA SOZINHA ao quebrar a linha, como no WhatsApp.
 *
 * "1. café" + quebra de linha abre "2. "; "- café" abre "- ". Num item vazio, a
 * quebra encerra a lista: tira o marcador e deixa a linha limpa. Quebrar no meio
 * de uma lista numerada renumera os itens que vêm logo depois.
 *
 * Função pura, como as de `formatacao-whatsapp.ts`: `null` quer dizer "não é
 * lista, deixe o navegador quebrar a linha como sempre".
 */
import type { TextoComSelecao } from "./formatacao-whatsapp";

/** Até 3 dígitos: "2026. " no começo da linha é um ano, não o item 2026. */
const NUMERADO = /^(\s*)(\d{1,3})\.\s/;
const MARCADOR = /^(\s*)([-*•])\s/;

export function continuarLista(entrada: TextoComSelecao): TextoComSelecao | null {
  const { texto } = entrada;
  const a = Math.min(entrada.inicio, entrada.fim);
  const b = Math.max(entrada.inicio, entrada.fim);
  // `lastIndexOf` com posição -1 olha a 0: no começo do texto não há quebra antes.
  const comeco = a === 0 ? 0 : texto.lastIndexOf("\n", a - 1) + 1;
  const quebra = texto.indexOf("\n", b);
  const fimDaLinha = quebra === -1 ? texto.length : quebra;
  const linha = texto.slice(comeco, fimDaLinha);

  const numerado = NUMERADO.exec(linha);
  const item = numerado ?? MARCADOR.exec(linha);
  // Cursor antes do fim do marcador: a pessoa está abrindo uma linha ACIMA do item.
  if (!item || a < comeco + item[0].length) return null;

  if (a === b && linha.slice(item[0].length).trim() === "") {
    return { texto: texto.slice(0, comeco) + texto.slice(fimDaLinha), inicio: comeco, fim: comeco };
  }

  const recuo = item[1]!;
  const numero = numerado ? Number(numerado[2]) + 1 : null;
  const marcador = `${recuo}${numero === null ? item[2] : `${numero}.`} `;
  const pos = a + 1 + marcador.length;
  const depois = texto.slice(b);
  return {
    texto: `${texto.slice(0, a)}\n${marcador}${numero === null ? depois : renumerar(depois, recuo, numero)}`,
    inicio: pos,
    fim: pos,
  };
}

/**
 * Os itens colados logo abaixo do novo seguem a conta a partir dele. Para na
 * primeira linha que não é o número esperado: ali começa outra coisa, e o número
 * que a pessoa escreveu fica como está.
 */
function renumerar(depois: string, recuo: string, numeroNovo: number): string {
  const [resto, ...linhas] = depois.split("\n");
  let esperado = numeroNovo;
  for (let i = 0; i < linhas.length; i++) {
    const m = NUMERADO.exec(linhas[i]!);
    if (!m || m[1] !== recuo || Number(m[2]) !== esperado) break;
    esperado++;
    linhas[i] = `${recuo}${esperado}.${linhas[i]!.slice(m[0].length - 1)}`;
  }
  return [resto, ...linhas].join("\n");
}
