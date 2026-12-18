/**
 * A chave Pix da empresa, para enviar na conversa com dois toques. Mora em
 * `organizations.settings.chave_pix`.
 *
 * Saem DUAS mensagens: os dados de quem recebe e, sozinha, a chave. O WhatsApp copia
 * a mensagem inteira, então a chave sozinha é o que funciona como "copiar chave" em
 * todo aparelho. O cartão nativo do WhatsApp (com o botão) não tem envio pela conexão por QR code.
 */
import { z } from "zod";

import { documentoDoPagador, isValidCnpj } from "@/lib/cobranca/documento";

export const TIPOS_DE_CHAVE = ["cnpj", "cpf", "email", "telefone", "aleatoria"] as const;
export type TipoDeChave = (typeof TIPOS_DE_CHAVE)[number];

export const ROTULO_DO_TIPO: Record<TipoDeChave, string> = {
  cnpj: "CNPJ",
  cpf: "CPF",
  email: "E-mail",
  telefone: "Telefone",
  aleatoria: "Chave aleatória",
};

export interface ChavePix {
  tipo: TipoDeChave;
  chave: string;
  titular: string;
}

/** A chave na forma em que o banco a aceita, ou `null` se não é uma chave desse tipo. */
export function normalizarChave(tipo: TipoDeChave, bruto: string): string | null {
  const s = bruto.trim();
  switch (tipo) {
    case "cnpj":
      return isValidCnpj(s) ? documentoDoPagador(s) : null;
    case "cpf": {
      const d = s.replace(/\D/g, "");
      return d.length === 11 ? documentoDoPagador(d) : null;
    }
    case "email":
      return s.length <= 77 && z.email().safeParse(s).success ? s.toLowerCase() : null;
    case "telefone": {
      const d = s.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
      return /^\d{10,11}$/.test(d) ? `+55${d}` : null;
    }
    case "aleatoria":
      return z.uuid().safeParse(s).success ? s.toLowerCase() : null;
  }
}

/** O que a configuração aceita gravar; devolve a chave já normalizada. */
export const chavePixEntradaSchema = z
  .object({
    tipo: z.enum(TIPOS_DE_CHAVE),
    chave: z.string().max(100),
    titular: z.string().trim().min(2).max(120).regex(/^[^*\r\n]+$/),
  })
  .strict()
  .transform((v, ctx): ChavePix => {
    const chave = normalizarChave(v.tipo, v.chave);
    if (!chave) {
      ctx.addIssue({ code: "custom", path: ["chave"], message: "chave_invalida" });
      return z.NEVER;
    }
    return { ...v, chave };
  });

/** Lê de `organizations.settings`. Nunca lança: valor torto é "sem chave". */
export function lerChavePix(settings: unknown): ChavePix | null {
  const bruto = settings && typeof settings === "object" ? (settings as Record<string, unknown>).chave_pix : null;
  const r = chavePixEntradaSchema.safeParse(bruto);
  return r.success ? r.data : null;
}

/** Como a chave aparece para quem lê (o CNPJ e o CPF com pontuação). */
export function chaveParaLer({ tipo, chave }: ChavePix): string {
  if (tipo === "cnpj") return chave.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");
  if (tipo === "cpf") return chave.replace(/^(.{3})(.{3})(.{3})(.{2})$/, "$1.$2.$3-$4");
  return chave;
}

/** As duas mensagens, na ordem. Sempre em português: são para o cliente, e Pix é do Brasil. */
export function mensagensDaChavePix(pix: ChavePix): [string, string] {
  return [
    `*Chave Pix (${ROTULO_DO_TIPO[pix.tipo]})*\n${pix.titular}\n${chaveParaLer(pix)}\n\nPara copiar, toque e segure a próxima mensagem.`,
    pix.chave,
  ];
}
