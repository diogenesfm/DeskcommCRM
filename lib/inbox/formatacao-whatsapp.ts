/**
 * Formatação no padrão do WhatsApp, aplicada sobre o texto e a seleção de um
 * campo de texto. O WhatsApp não tem HTML: a formatação são marcas no próprio
 * texto, e é isso que vai no corpo da mensagem.
 *
 *   *negrito*   _itálico_   ~tachado~   ```monoespaçado```
 *   1. lista numerada   - lista com marcadores   > citação
 *
 * Sublinhado NÃO existe no WhatsApp: qualquer marca inventada chegaria ao
 * cliente como caractere solto. Por isso não há botão de sublinhado.
 *
 * Funções puras: recebem texto e seleção, devolvem texto e a seleção nova.
 * Quem chama (a barra de formatação) só escreve o resultado no campo.
 */

export interface TextoComSelecao {
  texto: string;
  inicio: number;
  fim: number;
}

export type MarcaDeTrecho = "*" | "_" | "~" | "```";
export type TipoDeLinha = "numerada" | "marcadores" | "citacao";

/**
 * Envolve a seleção com a marca. Sem seleção, insere o par e põe o cursor no
 * meio. Se o trecho já está envolvido pela mesma marca, tira (alternar).
 *
 * Espaços nas pontas da seleção ficam DE FORA das marcas: o WhatsApp só
 * formata quando a marca encosta numa letra ("*oi *" chega cru).
 */
export function alternarMarca(entrada: TextoComSelecao, marca: MarcaDeTrecho): TextoComSelecao {
  const { texto } = entrada;
  let inicio = Math.min(entrada.inicio, entrada.fim);
  let fim = Math.max(entrada.inicio, entrada.fim);
  const n = marca.length;

  // Já envolvido: as marcas estão logo fora da seleção.
  if (fim > inicio && texto.slice(inicio - n, inicio) === marca && texto.slice(fim, fim + n) === marca) {
    return {
      texto: texto.slice(0, inicio - n) + texto.slice(inicio, fim) + texto.slice(fim + n),
      inicio: inicio - n,
      fim: fim - n,
    };
  }
  // Já envolvido: a seleção inclui as marcas.
  const selecionado = texto.slice(inicio, fim);
  if (selecionado.length > 2 * n && selecionado.startsWith(marca) && selecionado.endsWith(marca)) {
    const miolo = selecionado.slice(n, -n);
    return { texto: texto.slice(0, inicio) + miolo + texto.slice(fim), inicio, fim: inicio + miolo.length };
  }

  if (fim === inicio) {
    return { texto: texto.slice(0, inicio) + marca + marca + texto.slice(fim), inicio: inicio + n, fim: inicio + n };
  }

  while (inicio < fim && /\s/.test(texto[inicio]!)) inicio++;
  while (fim > inicio && /\s/.test(texto[fim - 1]!)) fim--;
  if (fim === inicio) {
    // Seleção só de espaços: nada a formatar, insere o par no começo dela.
    return { texto: texto.slice(0, inicio) + marca + marca + texto.slice(inicio), inicio: inicio + n, fim: inicio + n };
  }
  return {
    texto: texto.slice(0, inicio) + marca + texto.slice(inicio, fim) + marca + texto.slice(fim),
    inicio: inicio + n,
    fim: fim + n,
  };
}

const PADRAO_DO_PREFIXO: Record<TipoDeLinha, RegExp> = {
  numerada: /^\d+\.\s/,
  marcadores: /^[-*•]\s/,
  citacao: /^>\s?/,
};

/**
 * Aplica o prefixo de lista ou citação a cada linha tocada pela seleção (a
 * linha inteira, mesmo selecionada pela metade). Linhas vazias ficam como
 * estão. Se TODAS as linhas com texto já têm o prefixo, tira (alternar).
 * A seleção nova cobre o bloco inteiro, para um segundo clique desfazer.
 */
export function alternarLinhas(entrada: TextoComSelecao, tipo: TipoDeLinha): TextoComSelecao {
  const { texto } = entrada;
  const a = Math.min(entrada.inicio, entrada.fim);
  const b = Math.max(entrada.inicio, entrada.fim);
  const comecoDoBloco = texto.lastIndexOf("\n", a - 1) + 1;
  // Seleção que termina logo depois de uma quebra não puxa a linha seguinte.
  const ultimo = b > a && texto[b - 1] === "\n" ? b - 1 : b;
  const quebraDepois = texto.indexOf("\n", ultimo);
  const fimDoBloco = quebraDepois === -1 ? texto.length : quebraDepois;

  const linhas = texto.slice(comecoDoBloco, fimDoBloco).split("\n");
  const padrao = PADRAO_DO_PREFIXO[tipo];
  const comTexto = linhas.filter((l) => l.trim() !== "");
  const tirar = comTexto.length > 0 && comTexto.every((l) => padrao.test(l));

  let numero = 0;
  const novas = linhas.map((linha) => {
    if (linha.trim() === "") return linha;
    if (tirar) return linha.replace(padrao, "");
    // Troca de um tipo de lista para outro sem empilhar prefixos.
    const limpa = linha.replace(PADRAO_DO_PREFIXO.numerada, "").replace(PADRAO_DO_PREFIXO.marcadores, "");
    if (tipo === "numerada") return `${++numero}. ${limpa}`;
    if (tipo === "marcadores") return `- ${limpa}`;
    return `> ${linha}`;
  });

  const bloco = novas.join("\n");
  return {
    texto: texto.slice(0, comecoDoBloco) + bloco + texto.slice(fimDoBloco),
    inicio: comecoDoBloco,
    fim: comecoDoBloco + bloco.length,
  };
}

/** Insere um trecho (o emoji escolhido) no lugar da seleção e põe o cursor logo depois. */
export function inserirNoCursor(entrada: TextoComSelecao, trecho: string): TextoComSelecao {
  const a = Math.min(entrada.inicio, entrada.fim);
  const b = Math.max(entrada.inicio, entrada.fim);
  const pos = a + trecho.length;
  return { texto: entrada.texto.slice(0, a) + trecho + entrada.texto.slice(b), inicio: pos, fim: pos };
}
