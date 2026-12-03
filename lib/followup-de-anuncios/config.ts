/**
 * A configuração do follow-up de anúncios (`followup_de_anuncios_config`,
 * migration 9520). Sem linha, valem os padrões: a tela funciona antes de
 * qualquer configuração, e a leitura automática só grava situação (não mexe no
 * funil) até o admin ligar `mover_no_funil`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export interface ConfigDoFollowup {
  organization_id: string;
  dias_para_sair: number;
  horas_para_retomar: number;
  texto_de_retomada: string | null;
  leitura_automatica: boolean;
  mover_no_funil: boolean;
  auditoria_ativa: boolean;
  auditoria_dia: number;
  auditoria_origens: "anuncios" | "todos";
  ultima_auditoria: string | null;
  tz: string;
}

export const COLUNAS_DA_CONFIG =
  "organization_id, dias_para_sair, horas_para_retomar, texto_de_retomada, leitura_automatica, mover_no_funil, auditoria_ativa, auditoria_dia, auditoria_origens, ultima_auditoria, tz";

export function configPadrao(organizationId: string, tz?: string | null): ConfigDoFollowup {
  return {
    organization_id: organizationId,
    dias_para_sair: 15,
    horas_para_retomar: 20,
    texto_de_retomada: null,
    leitura_automatica: true,
    mover_no_funil: false,
    auditoria_ativa: false,
    auditoria_dia: 1,
    auditoria_origens: "anuncios",
    ultima_auditoria: null,
    tz: tz || "America/Sao_Paulo",
  };
}

/** Lê a configuração da organização (ou o padrão). LANÇA quando a leitura falha. */
export async function lerConfig(admin: SupabaseClient, organizationId: string): Promise<ConfigDoFollowup> {
  const { data, error } = await admin
    .from("followup_de_anuncios_config")
    .select(COLUNAS_DA_CONFIG)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new Error("Não foi possível ler a configuração do follow-up.");
  if (data) return data as unknown as ConfigDoFollowup;
  const { data: org } = await admin.from("organizations").select("timezone").eq("id", organizationId).maybeSingle();
  return configPadrao(organizationId, (org as { timezone?: string | null } | null)?.timezone ?? null);
}

export const configSchema = z.object({
  dias_para_sair: z.number().int().min(1).max(120),
  horas_para_retomar: z.number().int().min(1).max(720),
  texto_de_retomada: z.string().trim().max(1000).nullable(),
  leitura_automatica: z.boolean(),
  mover_no_funil: z.boolean(),
  auditoria_ativa: z.boolean(),
  auditoria_dia: z.number().int().min(1).max(7),
  auditoria_origens: z.enum(["anuncios", "todos"]),
});
export type EntradaDaConfig = z.infer<typeof configSchema>;
