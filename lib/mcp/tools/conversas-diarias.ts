/**
 * crm_daily_conversation_stats — as conversas de cada dia, só números
 * (docs/specs/conversas-diarias.md). Uma rotina do Claude chama todo dia às 21h,
 * então a resposta é compacta e basta uma chamada.
 *
 * Só leitura para quem chama: `recalcular` refaz a conta das mensagens, que é
 * derivada, e não altera nada que uma pessoa escreveu.
 */
import { z } from "zod";

import { calcularIntervalo, lerContexto, lerLinhas } from "@/lib/conversas-diarias/calculo";
import { diaDaSemana, TETO_DE_DIAS, TETO_DE_RECALCULO, type Linha } from "@/lib/conversas-diarias/regras";
import { diaNoFuso, diaValido, horaCurtaNoFuso } from "@/lib/operacao/regras";

import type { McpToolDefinition } from "../types";

const dia = z.string().refine(diaValido, "YYYY-MM-DD");

const shape = {
  data: dia.optional().describe("One day (YYYY-MM-DD). Default: today."),
  de: dia.optional().describe("First day of a range; use with `ate`."),
  ate: dia.optional(),
  recalcular: z.boolean().default(false).describe("true: count again now instead of reading the stored rows."),
};

function resposta(l: Linha, fuso: string) {
  return {
    dia: l.dia,
    dia_semana: diaDaSemana(l.dia),
    total: l.total,
    por_caixa: l.por_caixa.map(({ nome, total }) => ({ nome, total })),
    pessoas: l.pessoas,
    novos_no_dia: l.novos_no_dia,
    responderam_contato: l.responderam_contato,
    ja_conhecidos: l.ja_conhecidos,
    trocas_de_numero: l.trocas_de_numero,
    trocas_de_para: l.trocas_de_para,
    so_mensagens_nossas: l.so_mensagens_nossas,
    aguardando_atendimento: l.aguardando_atendimento,
    em_followup: l.em_followup,
    fechados: l.fechados,
    por_status: l.por_status,
    por_etapa: l.por_etapa?.map(({ nome, total }) => ({ nome, total })) ?? null,
    grupos_excluidos: l.grupos_excluidos,
    equipe_excluida: l.equipe_excluida,
    instagram_manual: l.instagram_manual,
    // Texto livre da equipe pode trazer nome de cliente: aqui só se diz que existe.
    tem_observacao: l.observacao !== null,
    hora_contagem: horaCurtaNoFuso(l.calculado_em, fuso),
    parcial: l.parcial,
    fonte: l.fonte,
  };
}

export const crmDailyConversationStats: McpToolDefinition<typeof shape> = {
  name: "crm_daily_conversation_stats",
  description:
    "Daily conversation counts of this company, numbers only, one row per day (company time zone; groups and staff excluded). " +
    "novos_no_dia: leads who had never written before. trocas_de_numero: customers who moved to another company number. " +
    "null means not measured, never zero.",
  inputSchema: shape,
  category: "read",
  requiresRole: "manager",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const c = await lerContexto(ctx.supabase, ctx.organizationId);
    const hoje = diaNoFuso(new Date(), c.fuso);
    if (Boolean(input.de) !== Boolean(input.ate)) return { erro: "intervalo_incompleto", mensagem: "Use `de` e `ate` juntos." };
    const de = input.de ?? input.data ?? hoje;
    const ate = input.ate ?? input.data ?? hoje;
    const dias = (Date.parse(ate) - Date.parse(de)) / 86_400_000 + 1;
    const teto = input.recalcular ? TETO_DE_RECALCULO : TETO_DE_DIAS;
    if (dias < 1 || dias > teto) return { erro: "intervalo_invalido", mensagem: `Use de 1 a ${teto} dias.` };

    if (input.recalcular) await calcularIntervalo(ctx.supabase, c, de, ate);
    let linhas = await lerLinhas(ctx.supabase, ctx.organizationId, de, ate);
    // Um dia só e ainda sem linha: conta na hora, para uma chamada bastar.
    if (!linhas.length && de === ate) linhas = await calcularIntervalo(ctx.supabase, c, de, ate);
    return { fuso: c.fuso, dias: linhas.map((l) => resposta(l, c.fuso)) };
  },
};
