/** O que as rotas aceitam. */
import { z } from "zod";

import { SISTEMAS } from "@/lib/programas/lista";
import { TETO_DA_IMPORTACAO, lerSite } from "@/lib/programas/planilha";

const opcional = (teto: number) => z.string().trim().max(teto).nullish().transform((s) => s || null);
const data = z.iso.date();

export const programaSchema = z.object({
  nome: z.string().trim().min(1).max(120),
  versoes: opcional(200),
  sistema: z.enum(SISTEMAS).nullish().transform((s) => s ?? null),
  site: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .refine((s) => !s || lerSite(s) !== null)
    .transform((s) => (s ? lerSite(s) : null)),
  licenca: opcional(200),
  requisitos: opcional(500),
  remoto: z.boolean().nullish().transform((v) => v ?? null),
  valor: opcional(200),
  observacoes: opcional(1000),
});
export const importacaoSchema = z.object({ linhas: z.array(programaSchema).min(1).max(TETO_DA_IMPORTACAO) });

export const pedidoSchema = z.object({
  programa: z.string().trim().min(2).max(120),
  versao: opcional(80),
  sistema: z.enum(["windows", "mac"]).nullish().transform((s) => s ?? null),
  uso: opcional(300),
  tem_licenca: z.boolean().nullish().transform((v) => v ?? null),
  precisa_ate: data.nullish().transform((v) => v ?? null),
  responder_ate: data,
});

export const respostaSchema = z.discriminatedUnion("resultado", [
  z.object({ resultado: z.literal("conseguimos"), programa: programaSchema }),
  z.object({ resultado: z.literal("nao_conseguimos"), motivo: z.string().trim().min(3).max(300), alternativa: opcional(120) }),
]);
export const mensagemSchema = z.union([z.object({ programa_id: z.uuid() }).strict(), z.object({ pedido_id: z.uuid() }).strict()]);
