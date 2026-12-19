/**
 * crm_list_relatorios_da_equipe — os relatórios do dia da equipe NA FORMA DO
 * QUADRO DE METAS (docs/specs/avisos-e-relatorios-da-equipe.md, seção 5):
 * `{pid, data, c, obs, ausente, nota, aviso}`, com `pid` = o apelido da pessoa.
 *
 * O Quadro é um artefato do claude.ai que busca por este conector e junta os
 * relatórios pela chave pessoa + data. Só leitura, só admin: são números de
 * desempenho de funcionários.
 */
import { z } from "zod";

import type { McpToolDefinition } from "../types";

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const shape = {
  de: dia.describe("First day (YYYY-MM-DD). Default: 30 days before `ate`."),
  ate: dia.optional().describe("Last day (YYYY-MM-DD). Default: today."),
  pid: z.string().max(40).optional().describe("Only this person (the nickname used on the goals board)."),
};

interface Linha {
  data: string;
  c: Record<string, unknown>;
  checklist: { item: string; feito: boolean }[];
  obs: string | null;
  ausente: boolean;
  nota: string | null;
  aviso: string | null;
  situacao: string;
  membro: { apelido: string | null; nome: string } | null;
}

export const crmListRelatoriosDaEquipe: McpToolDefinition<typeof shape> = {
  name: "crm_list_relatorios_da_equipe",
  description:
    "Lists the team's end-of-day reports (sent in the WhatsApp group and read by the CRM), in the goals-board shape: " +
    "{pid, data, c, obs, ausente, nota, aviso} plus checklist and situacao ('lido', 'a_conferir', 'corrigido', 'ausente'). " +
    "pid is the person's nickname; people without a nickname are skipped. c holds the counters with the board keys. " +
    "Merge by pid + data; a report 'a_conferir' may have wrong or missing numbers.",
  inputSchema: shape,
  category: "read",
  requiresRole: "admin",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const ate = input.ate ?? new Date().toISOString().slice(0, 10);
    const de = input.de ?? new Date(Date.parse(`${ate}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
    let q = ctx.supabase
      .from("relatorios_da_equipe")
      .select(
        "data, c, checklist, obs, ausente, nota, aviso, situacao, membro:equipe_avisos!relatorios_da_equipe_organization_id_membro_id_fkey!inner(apelido, nome)",
      )
      .eq("organization_id", ctx.organizationId)
      .gte("data", de)
      .lte("data", ate)
      .order("data", { ascending: true })
      .limit(1000);
    if (input.pid) q = q.eq("membro.apelido", input.pid.toLowerCase());
    const { data, error } = await q;
    if (error) return { relatorios: [], motivo: "leitura_falhou" };
    const relatorios = ((data ?? []) as unknown as Linha[])
      .filter((r) => r.membro?.apelido)
      .map((r) => ({
        pid: r.membro?.apelido as string,
        nome: r.membro?.nome ?? null,
        data: r.data,
        ...(r.ausente ? { ausente: true, nota: r.nota ?? "Não veio" } : { c: r.c }),
        ...(r.obs ? { obs: r.obs } : {}),
        ...(r.aviso ? { aviso: r.aviso } : {}),
        checklist: r.checklist,
        situacao: r.situacao,
      }));
    if (!relatorios.length) {
      // Vazio sem motivo parecia defeito: diz se a checagem nunca foi ligada.
      const { data: cfg } = await ctx.supabase
        .from("relatorios_da_equipe_config")
        .select("ativo, grupos")
        .eq("organization_id", ctx.organizationId)
        .maybeSingle();
      const c = cfg as { ativo: boolean; grupos: string[] } | null;
      if (!c?.ativo || !c.grupos.length) return { de, ate, relatorios, motivo: "checagem_nao_configurada" };
    }
    return { de, ate, relatorios };
  },
};
