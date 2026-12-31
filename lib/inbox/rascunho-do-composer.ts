/** O que a caixa de mensagem guarda de cada conversa, e como se junta o que volta de um envio que falhou. */
import type { MencaoEscolhida } from "@/lib/notifications/mentions";

export interface RascunhoDoComposer {
  texto: string;
  arquivos: File[];
  legenda: string | null;
  modo: "reply" | "note";
  modoDosArquivos: "reply" | "note";
  mencoes: MencaoEscolhida[];
  cursor: number;
  sugestaoUsada: boolean;
}

/** Há algo a guardar? Texto, anexo, o modo nota ou a sugestão já usada. */
export function rascunhoTemConteudo(r: RascunhoDoComposer): boolean {
  return Boolean(r.texto || r.arquivos.length || r.modo === "note" || r.sugestaoUsada);
}

/**
 * Chegou um texto pronto na conversa que já está aberta. O que a pessoa escreveu
 * fica, depois dele; o texto pronto anterior, intocado, dá lugar ao novo.
 * `null`: não havia nada a preservar.
 */
export function receberTextoPronto(
  textoNovo: string,
  escrito: RascunhoDoComposer | null | undefined,
  textoProntoAnterior: string | null,
): RascunhoDoComposer | null {
  if (!escrito || (!escrito.texto && !escrito.arquivos.length)) return null;
  if (!escrito.arquivos.length && escrito.texto === textoProntoAnterior) return null;
  const novo: RascunhoDoComposer = {
    texto: textoNovo, arquivos: [], legenda: null, modo: "reply", modoDosArquivos: "reply", mencoes: [], cursor: textoNovo.length, sugestaoUsada: false,
  };
  return juntarRascunhos(novo, { ...escrito, sugestaoUsada: false });
}

/**
 * Junta o que não saiu com o que já está escrito na MESMA conversa.
 * Se um dos dois é nota interna, o resultado é nota: texto interno nunca pode
 * cair no campo que vai para o cliente.
 */
export function juntarRascunhos(
  devolvido: RascunhoDoComposer,
  atual: RascunhoDoComposer | null | undefined,
): RascunhoDoComposer {
  if (!atual || (!atual.texto && !atual.arquivos.length)) return devolvido;
  const texto = [devolvido.texto, atual.texto].filter(Boolean).join("\n");
  return {
    texto,
    arquivos: [...devolvido.arquivos, ...atual.arquivos],
    legenda: devolvido.legenda ?? atual.legenda,
    modo: devolvido.modo === "note" || atual.modo === "note" ? "note" : "reply",
    modoDosArquivos:
      (devolvido.arquivos.length > 0 && devolvido.modoDosArquivos === "note") ||
      (atual.arquivos.length > 0 && atual.modoDosArquivos === "note")
        ? "note"
        : "reply",
    mencoes: [...devolvido.mencoes, ...atual.mencoes].map(({ id, nome }) => ({ id, nome })),
    cursor: texto.length,
    sugestaoUsada: devolvido.sugestaoUsada || atual.sugestaoUsada,
  };
}
