/**
 * O SALDO ESTIMADO DE CADA PROVEDOR DE IA — a conta, sem banco e sem rede.
 *
 * OpenRouter e DeepSeek informam o saldo pela chave (`leitura-no-provedor.ts`), e
 * esse número vale quando a leitura dá certo. Google e Anthropic não informam. O administrador
 * informa o saldo e as recargas; o CRM desconta o custo que já grava em
 * `llm_calls`. É estimativa: o uso da mesma chave fora do CRM não aparece aqui, e
 * "Corrigir saldo" recomeça a conta. Desenho: docs/specs/saldo-dos-provedores-de-ia.md.
 */
import { z } from "zod";

import { PROVEDOR_POR_ASSINATURA, PROVEDORES } from "@/lib/ai/pontos/provedores";

const DIA_MS = 86_400_000;
/** Com este tanto de dias ou menos, o cartão avisa. */
export const DIAS_PARA_AVISAR = 7;
/** O histórico de chamadas dura 400 dias; antes disso a tela pede um saldo novo. */
export const DIAS_PARA_CORRIGIR = 365;

/** Só quem cobra crédito em dólar: assinatura não tem saldo a descontar. */
export function provedorTemSaldo(id: string): boolean {
  return id !== PROVEDOR_POR_ASSINATURA && PROVEDORES.some((p) => p.id === id);
}

const numero = z.coerce.number();

/** Uma linha de `fn_saldo_dos_provedores`. */
export const linhaDeSaldoSchema = z.object({
  provider: z.string(),
  informado_cents: numero.nullable(),
  informado_em: z.string().nullable(),
  recargas_cents: numero,
  gasto_desde_cents: numero,
  gasto_7d_cents: numero,
  gasto_30d_cents: numero,
  /** O primeiro gasto dos últimos 30 dias. */
  primeiro_gasto_em: z.string().nullable(),
  chamadas_sem_custo: numero,
});
export type LinhaDeSaldo = z.infer<typeof linhaDeSaldoSchema>;

export type SituacaoDoSaldo = "sem_saldo_informado" | "ok" | "baixo" | "acabou";

export interface SaldoDoProvedor {
  provider: string;
  situacao: SituacaoDoSaldo;
  /** De onde veio `saldo_cents`: lido na conta do provedor ou informado à mão. */
  fonte: "provedor" | "informado";
  /** Nulo enquanto ninguém informou o saldo. Nunca negativo. */
  saldo_cents: number | null;
  /** O saldo informado mais as recargas. Nulo no saldo lido no provedor. */
  total_cents: number | null;
  gasto_desde_cents: number;
  gasto_30d_cents: number;
  ritmo_diario_cents: number;
  /** Nulo sem saldo informado ou sem gasto nos últimos 7 dias. */
  dias_restantes: number | null;
  informado_em: string | null;
  pede_correcao: boolean;
  chamadas_sem_custo: number;
  /** O provedor recusou chamada por falta de crédito, e nenhuma deu certo depois. */
  recusado_por_credito: boolean;
}

/** `lidoCents` = o saldo lido na conta do provedor; nulo cai no informado à mão. */
export function calcularSaldo(
  l: LinhaDeSaldo,
  recusado: boolean,
  agora: Date,
  lidoCents: number | null = null,
): SaldoDoProvedor {
  const lido = lidoCents !== null;
  const total = lido || l.informado_cents === null ? null : l.informado_cents + l.recargas_cents;
  const bruto = total === null ? lidoCents : total - l.gasto_desde_cents;
  const saldo = bruto === null ? null : Math.max(0, bruto);

  // Provedor em uso há menos de 7 dias divide pelos dias que existem: dividir por
  // 7 mostraria um ritmo menor que o real e dias que não vão durar.
  const desdeOPrimeiro = l.primeiro_gasto_em
    ? (agora.getTime() - new Date(l.primeiro_gasto_em).getTime()) / DIA_MS
    : 7;
  const ritmo = l.gasto_7d_cents / Math.min(7, Math.max(1, desdeOPrimeiro));
  const dias = saldo === null || ritmo <= 0 ? null : Math.floor(saldo / ritmo);

  const idadeEmDias = !lido && l.informado_em
    ? (agora.getTime() - new Date(l.informado_em).getTime()) / DIA_MS
    : 0;

  let situacao: SituacaoDoSaldo = "ok";
  if (recusado || saldo === 0) situacao = "acabou";
  else if (saldo === null) situacao = "sem_saldo_informado";
  else if (dias !== null && dias <= DIAS_PARA_AVISAR) situacao = "baixo";

  return {
    provider: l.provider,
    situacao,
    fonte: lido ? "provedor" : "informado",
    saldo_cents: saldo,
    total_cents: total,
    gasto_desde_cents: l.gasto_desde_cents,
    gasto_30d_cents: l.gasto_30d_cents,
    ritmo_diario_cents: ritmo,
    dias_restantes: dias,
    informado_em: l.informado_em,
    pede_correcao: (bruto !== null && bruto < 0) || idadeEmDias > DIAS_PARA_CORRIGIR,
    chamadas_sem_custo: l.chamadas_sem_custo,
    recusado_por_credito: recusado,
  };
}

/**
 * Os provedores que pedem a faixa do administrador. Quem já recusou por falta de
 * crédito fica de fora: a faixa de saldo insuficiente já fala dele.
 */
export function saldosQuePedemAviso<T extends Pick<SaldoDoProvedor, "situacao" | "recusado_por_credito">>(
  saldos: readonly T[],
): T[] {
  return saldos.filter((s) => (s.situacao === "baixo" || s.situacao === "acabou") && !s.recusado_por_credito);
}

/** O que a tela manda. `cotacao` = quantos reais custa um dólar. */
export const registroDeSaldoSchema = z
  .object({
    provider: z.string().refine(provedorTemSaldo),
    tipo: z.enum(["saldo", "recarga"]),
    valor_cents: z.number().int().min(0).max(100_000_000),
    currency: z.enum(["USD", "BRL"]),
    cotacao: z.number().min(0.01).max(1000).optional(),
  })
  .strict()
  .refine((v) => v.tipo === "saldo" || v.valor_cents > 0, { path: ["valor_cents"] })
  .refine((v) => (v.currency === "BRL") === (v.cotacao !== undefined), { path: ["cotacao"] });
export type RegistroDeSaldo = z.infer<typeof registroDeSaldoSchema>;

/** O valor em centavo de dólar, com as 4 casas que a coluna guarda. */
export function emDolar(r: Pick<RegistroDeSaldo, "valor_cents" | "currency" | "cotacao">): number {
  if (r.currency === "USD" || !r.cotacao) return r.valor_cents;
  return Math.round((r.valor_cents / r.cotacao) * 10_000) / 10_000;
}
