/**
 * O FILTRO "HOJE" DA CAIXA DE ENTRADA (docs/specs/caixa-de-entrada.md).
 *
 * Só as conversas com mensagem, recebida ou enviada, desde a 0h de Brasília. O
 * começo do dia é calculado no SERVIDOR: o relógio do aparelho de quem atende
 * pode estar errado ou em outro fuso, e a lista e o número da aba precisam
 * responder à mesma pergunta. Quem lista e quem conta chamam esta função.
 */
import { instanteDe, partesNoFuso } from "@/lib/agenda/fuso";
import { FUSO_PADRAO } from "@/lib/tempo/fusos";

/** O instante (ISO, UTC) em que começou o dia de hoje em Brasília. */
export function inicioDeHoje(agora: Date = new Date()): string {
  const { ano, mes, dia } = partesNoFuso(agora, FUSO_PADRAO);
  return instanteDe({ ano, mes, dia }, FUSO_PADRAO).toISOString();
}

/** Aplica o corte na consulta de `conversations`. */
export function soComMensagemDeHoje<Q>(consulta: Q, agora: Date = new Date()): Q {
  // Sem restrição recursiva no tipo, pelo motivo escrito em `soQuemAguardaResposta`.
  type Consulta = { gte(coluna: string, valor: string): unknown };
  return (consulta as unknown as Consulta).gte("last_message_at", inicioDeHoje(agora)) as Q;
}
