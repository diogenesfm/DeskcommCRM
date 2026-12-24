/**
 * CONVERSAS DIÁRIAS — leitura e gravação (docs/specs/conversas-diarias.md).
 *
 * Tarefa, tela e ferramenta do Claude passam por aqui, com o cliente de
 * serviço: a organização vem sempre escrita, nunca do pedido.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { diaNoFuso, diaSeguinte, limitesDoDia } from "@/lib/operacao/regras";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

import {
  COLUNAS,
  caixaSchema,
  estadoAindaVale,
  FONTE_DO_CRM,
  lerConfiguracao,
  linhaSchema,
  papelDaCaixa,
  type Configuracao,
  type Linha,
} from "./regras";

export const TABELA = "conversas_diarias";

export interface Contexto {
  orgId: string;
  fuso: string;
  config: Configuracao;
}

export async function lerContexto(admin: SupabaseClient, orgId: string): Promise<Contexto> {
  const { data, error } = await admin.from("organizations").select("timezone, settings").eq("id", orgId).maybeSingle();
  if (error || !data) throw new Error(`organização não lida: ${error?.message ?? "ausente"}`);
  const org = data as { timezone: string | null; settings: unknown };
  return { orgId, fuso: fusoUtilizavel(org.timezone), config: lerConfiguracao(org.settings) };
}

export async function lerLinhas(admin: SupabaseClient, orgId: string, de: string, ate: string): Promise<Linha[]> {
  const { data, error } = await admin
    .from(TABELA)
    .select(COLUNAS)
    .eq("organization_id", orgId)
    .gte("dia", de)
    .lte("dia", ate)
    .order("dia", { ascending: true })
    .limit(1000);
  if (error) throw new Error(`conversas diárias não lidas: ${error.message}`);
  return linhaSchema.array().parse(data ?? []);
}

/** O dia da primeira conversa da empresa no CRM: antes dele não há o que contar. */
export async function primeiroDia(admin: SupabaseClient, ctx: Contexto): Promise<string | null> {
  const { data, error } = await admin
    .from("conversations")
    .select("created_at")
    .eq("organization_id", ctx.orgId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`conversas não lidas: ${error.message}`);
  const em = (data as { created_at: string } | null)?.created_at;
  return em ? diaNoFuso(new Date(em), ctx.fuso) : null;
}

const caixasSchema = z.array(z.object({ caixa: z.string(), id: z.string(), nome: z.string(), ids: z.array(z.string()) }));

export async function lerCaixas(admin: SupabaseClient, orgId: string) {
  const { data, error } = await admin.rpc("fn_caixas_da_organizacao", { p_org: orgId });
  if (error) throw new Error(`números da empresa não lidos: ${error.message}`);
  return caixasSchema.parse(data ?? []);
}

const somaSchema = linhaSchema
  .omit({ dia: true, instagram_manual: true, observacao: true, calculado_em: true, parcial: true, fonte: true })
  .extend({ por_caixa: z.array(caixaSchema.omit({ papel: true })) });

/**
 * Calcula e grava um dia. Devolve `null` quando o dia veio de importação: ele
 * nunca é recalculado. `instagram_manual` e `observacao` não entram no upsert,
 * então o que a pessoa escreveu fica.
 */
export async function calcularDia(
  admin: SupabaseClient,
  ctx: Contexto,
  dia: string,
  agora = new Date(),
): Promise<Linha | null> {
  const [gravada] = await lerLinhas(admin, ctx.orgId, dia, dia);
  if (gravada && gravada.fonte !== FONTE_DO_CRM) return null;

  const { inicio, fim } = limitesDoDia(dia, ctx.fuso);
  const estadoAtual = estadoAindaVale(dia, agora, ctx.fuso);
  const [{ data, error }, caixas] = await Promise.all([
    admin.rpc("fn_conversas_do_dia", {
      p_org: ctx.orgId,
      p_inicio: inicio.toISOString(),
      p_fim: fim.toISOString(),
      p_estado_atual: estadoAtual,
      p_etapas_followup: ctx.config.etapas_followup,
      p_etapas_fechado: ctx.config.etapas_fechado,
    }),
    lerCaixas(admin, ctx.orgId),
  ]);
  if (error) throw new Error(`contagem de ${dia} falhou: ${error.message}`);
  const { em_followup, por_status, por_etapa, ...soma } = somaSchema.parse(data);

  const { data: salva, error: erroAoGravar } = await admin
    .from(TABELA)
    .upsert(
      {
        organization_id: ctx.orgId,
        dia,
        ...soma,
        por_caixa: soma.por_caixa.map((c) => ({
          ...c,
          papel: papelDaCaixa(caixas.find((x) => x.id === c.id) ?? { nome: c.nome, ids: [] }, ctx.config),
        })),
        // Fora do dia corrente o estado não é medido: o que já estava gravado fica.
        ...(estadoAtual ? { em_followup, por_status, por_etapa } : {}),
        calculado_em: agora.toISOString(),
        parcial: fim > agora,
        fonte: FONTE_DO_CRM,
        updated_at: agora.toISOString(),
      },
      { onConflict: "organization_id,dia" },
    )
    .select(COLUNAS)
    .single();
  if (erroAoGravar) throw new Error(`gravação de ${dia} falhou: ${erroAoGravar.message}`);
  return linhaSchema.parse(salva);
}

/** Calcula os dias do intervalo que têm o que contar: do primeiro registro até hoje. */
export async function calcularIntervalo(
  admin: SupabaseClient,
  ctx: Contexto,
  de: string,
  ate: string,
  agora = new Date(),
): Promise<Linha[]> {
  const inicio = await primeiroDia(admin, ctx);
  const hoje = diaNoFuso(agora, ctx.fuso);
  const saida: Linha[] = [];
  if (!inicio) return saida;
  for (let dia = de > inicio ? de : inicio; dia <= ate && dia <= hoje; dia = diaSeguinte(dia)) {
    const linha = await calcularDia(admin, ctx, dia, agora);
    if (linha) saida.push(linha);
  }
  return saida;
}
