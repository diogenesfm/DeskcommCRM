/**
 * A leitura dos parâmetros das rotas de leitura do follow-up: canal, período
 * (aaaa-mm-dd no fuso da empresa) e agrupamento.
 */
import { z } from "zod";
import { dataIsoNoFuso } from "@/lib/propostas/data-no-fuso";
import { instanteNoFuso } from "./leitura";
import { FILTROS_DE_CANAL } from "./vocabulario";

const DATA = /^\d{4}-\d{2}-\d{2}$/;

export const consultaSchema = z.object({
  canal: z.enum(FILTROS_DE_CANAL).default("anuncios"),
  de: z.string().regex(DATA).optional(),
  ate: z.string().regex(DATA).optional(),
  agrupar: z.enum(["dia", "semana", "mes"]).default("dia"),
  /** `u:<usuário>`, `m:<pessoa da equipe>` ou `ninguem` (`donosDaConversa`). */
  responsavel: z.string().regex(/^(ninguem|[um]:[0-9a-f-]{36})$/).optional(),
});

export function lerConsulta(url: string) {
  return consultaSchema.safeParse(Object.fromEntries(new URL(url).searchParams.entries()));
}

/**
 * O intervalo em instantes: do começo do dia `de` ao fim do dia `ate`, no fuso
 * da empresa. Sem datas, os últimos `diasPadrao` dias até hoje. Teto de 366 dias.
 */
export function intervalo(
  de: string | undefined,
  ate: string | undefined,
  tz: string,
  diasPadrao: number,
  agora = new Date(),
): { de: Date; ate: Date } | null {
  const hoje = dataIsoNoFuso(agora, tz);
  const ateIso = ate ?? hoje;
  const deIso = de ?? dataIsoNoFuso(new Date(agora.getTime() - (diasPadrao - 1) * 86_400_000), tz);
  if (deIso > ateIso) return null;
  const [a1, m1, d1] = deIso.split("-").map(Number) as [number, number, number];
  const [a2, m2, d2] = ateIso.split("-").map(Number) as [number, number, number];
  const inicio = instanteNoFuso(a1, m1, d1, 0, 0, tz);
  const fim = new Date(instanteNoFuso(a2, m2, d2 + 1, 0, 0, tz).getTime() - 1);
  if (fim.getTime() - inicio.getTime() > 367 * 86_400_000) return null;
  return { de: inicio, ate: fim };
}
