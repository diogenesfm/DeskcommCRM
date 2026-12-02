/**
 * A formatação do WhatsApp, para a PRÉVIA do aviso (a mensagem sai como texto
 * puro; quem formata é o aplicativo de quem recebe).
 *
 * `*negrito*`, `_itálico_`, `~riscado~` e ```` ```monoespaçado``` ```` viram
 * trechos marcados. Puro e sem HTML: a tela monta os elementos a partir dos
 * trechos, então nada do texto é interpretado como marcação da página.
 *
 * A regra é a do aplicativo: o marcador abre colado no início de uma palavra e
 * fecha colado no fim de uma, sem atravessar linha. `2*3*4` não vira negrito
 * porque o `*` está no meio de uma palavra.
 */
export type Estilo = "negrito" | "italico" | "riscado" | "mono";

export interface Trecho {
  texto: string;
  estilos: Estilo[];
}

const MARCADORES: { abre: string; estilo: Estilo }[] = [
  { abre: "```", estilo: "mono" },
  { abre: "*", estilo: "negrito" },
  { abre: "_", estilo: "italico" },
  { abre: "~", estilo: "riscado" },
];

const ehLetraOuNumero = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

export function trechosDoWhatsapp(texto: string, estilos: Estilo[] = []): Trecho[] {
  const saida: Trecho[] = [];
  let corrido = "";
  let i = 0;
  const empurrar = () => {
    if (corrido) saida.push({ texto: corrido, estilos });
    corrido = "";
  };
  while (i < texto.length) {
    let casou = false;
    for (const { abre, estilo } of MARCADORES) {
      if (!texto.startsWith(abre, i) || estilos.includes(estilo)) continue;
      // Abre no início de palavra: antes não pode ser letra/número.
      if (ehLetraOuNumero(texto[i - 1])) continue;
      const inicio = i + abre.length;
      const depoisDoMarcador = texto[inicio];
      if (!depoisDoMarcador || /\s/.test(depoisDoMarcador)) continue;
      let fim = texto.indexOf(abre, inicio + 1);
      while (fim !== -1) {
        const dentro = texto.slice(inicio, fim);
        const antesDoFim = texto[fim - 1];
        const depoisDoFim = texto[fim + abre.length];
        if (dentro.includes("\n")) {
          fim = -1;
          break;
        }
        if (antesDoFim && !/\s/.test(antesDoFim) && !ehLetraOuNumero(depoisDoFim)) break;
        fim = texto.indexOf(abre, fim + 1);
      }
      if (fim === -1) continue;
      empurrar();
      const dentro = texto.slice(inicio, fim);
      saida.push(...(estilo === "mono" ? [{ texto: dentro, estilos: [...estilos, estilo] }] : trechosDoWhatsapp(dentro, [...estilos, estilo])));
      i = fim + abre.length;
      casou = true;
      break;
    }
    if (!casou) {
      corrido += texto[i];
      i++;
    }
  }
  empurrar();
  return saida;
}

/** Envolve a seleção com o marcador (o que os botões B, I, S e </> fazem). */
export function aplicarMarcador(
  texto: string,
  inicio: number,
  fim: number,
  marcador: "*" | "_" | "~" | "```",
): { texto: string; cursor: number } {
  const selecao = texto.slice(inicio, fim);
  const novo = `${texto.slice(0, inicio)}${marcador}${selecao}${marcador}${texto.slice(fim)}`;
  return { texto: novo, cursor: selecao ? fim + marcador.length * 2 : inicio + marcador.length };
}
