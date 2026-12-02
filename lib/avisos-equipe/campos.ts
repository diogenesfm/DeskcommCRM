/** Os campos do relatório do dia de cada pessoa: puro, para a tela e o servidor. */
import { z } from "zod";

export interface CampoDoRelatorio {
  /** A chave no Quadro de Metas (`prospects`, `vendasValor`…). */
  chave: string;
  /** O que a linha do relatório diz, para o modelo achar o número. */
  descricao: string;
  tipo: "numero" | "sim_nao" | "texto";
}

export const campoDoRelatorioSchema = z.object({
  chave: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/, "chave_invalida"),
  descricao: z.string().trim().min(1).max(200),
  tipo: z.enum(["numero", "sim_nao", "texto"]).default("numero"),
});
export const camposDoRelatorioSchema = z.array(campoDoRelatorioSchema).max(40);
