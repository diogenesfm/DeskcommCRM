/**
 * Cadastro da equipe que recebe avisos (docs/specs/avisos-e-relatorios-da-equipe.md, seção 1).
 *
 * O telefone é guardado em E.164 (`+55…`), na grafia canônica do Brasil
 * (`canonicalPhoneBR`), para casar com o contato que o WhatsApp cria. O apelido
 * é o `id` da pessoa no Quadro de Metas (`ana`, `filipi`…) e é o que liga o
 * relatório do dia à linha certa do Quadro.
 */
import { z } from "zod";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { camposDoRelatorioSchema, type CampoDoRelatorio } from "@/lib/avisos-equipe/campos";

/**
 * Telefone digitado do jeito que a pessoa escreve ("(62) 9 8189-3454",
 * "+55 62 98189-3454") → `+5562981893454`. Sem DDI, assume o Brasil. Devolve
 * `null` quando não sobra um número discável.
 */
export function telefoneDaEquipe(bruto: string): string | null {
  const digitos = bruto.replace(/\D/g, "");
  if (digitos.length < 10 || digitos.length > 15) return null;
  const comDdi = digitos.length <= 11 ? `55${digitos}` : digitos;
  const canonico = canonicalPhoneBR(`+${comDdi}`).replace(/\D/g, "");
  const final = `+${canonico || comDdi}`;
  return /^\+[1-9]\d{7,14}$/.test(final) ? final : null;
}

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v.length ? v : null))
    .nullable()
    .optional();

export const membroDaEquipeSchema = z.object({
  nome: z.string().trim().min(1, "nome_vazio").max(120),
  telefone: z
    .string()
    .trim()
    .transform((v, ctx) => {
      const t = telefoneDaEquipe(v);
      if (!t) {
        ctx.addIssue({ code: "custom", message: "telefone_invalido" });
        return z.NEVER;
      }
      return t;
    }),
  empresa: textoOpcional(80),
  funcao: textoOpcional(160),
  apelido: z
    .string()
    .trim()
    .toLowerCase()
    .max(40)
    .transform((v) => (v.length ? v : null))
    .refine((v) => v === null || /^[a-z0-9_-]{1,40}$/.test(v), "apelido_invalido")
    .nullable()
    .optional(),
  ativo: z.boolean().optional(),
  /** Os contadores que a pessoa informa no relatório do dia (chaves do Quadro de Metas). */
  campos_do_relatorio: camposDoRelatorioSchema.optional(),
});

export const membroDaEquipePatchSchema = membroDaEquipeSchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  "nada_para_alterar",
);

export type MembroDaEquipeInput = z.infer<typeof membroDaEquipeSchema>;

export const COLUNAS_DA_EQUIPE =
  "id, nome, telefone, empresa, funcao, apelido, ativo, contact_id, campos_do_relatorio, created_at, updated_at";

export interface MembroDaEquipe {
  id: string;
  nome: string;
  telefone: string;
  empresa: string | null;
  funcao: string | null;
  apelido: string | null;
  ativo: boolean;
  contact_id: string | null;
  campos_do_relatorio: CampoDoRelatorio[];
  created_at: string;
  updated_at: string;
}

/** Erro do Postgres de índice único → qual campo repetiu. */
export function campoRepetido(mensagem: string | undefined): "telefone" | "apelido" | null {
  if (!mensagem) return null;
  if (mensagem.includes("equipe_avisos_telefone_unico")) return "telefone";
  if (mensagem.includes("equipe_avisos_apelido_unico")) return "apelido";
  return null;
}
