/** A lista de programas que a empresa instala (docs/specs/lista-de-programas.md). Só existe com a função ligada. */
import { z } from "zod";

import type { McpToolDefinition } from "../types";
import { funcaoLigada } from "@/lib/instalacao/funcao-fechada";
import { lerProgramas } from "@/lib/programas/banco";
import { procurarProgramas } from "@/lib/programas/lista";

const shape = { busca: z.string().trim().min(2).max(120).describe("Nome do programa") };
const LIMITE = 8;

export const crmSearchPrograms: McpToolDefinition<typeof shape> = {
  name: "crm_search_programs",
  description: "Procura na lista de programas que a empresa instala: versões, sistema, licença e valor. Use antes de dizer se instala um programa.",
  inputSchema: shape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  termoBuscado: (input) => input.busca,
  motivoDoVazio: (r) => ((r as { programas?: unknown[] }).programas?.length === 0 ? "nao_encontrado" : null),
  handler: async (input, ctx) => {
    if (!(await funcaoLigada("programas", ctx.organizationId))) return { erro: "funcao_desligada", mensagem: "A lista de programas está desligada nesta empresa." };
    const achados = procurarProgramas(await lerProgramas(ctx.supabase, ctx.organizationId), input.busca);
    return {
      programas: achados.slice(0, LIMITE).map(({ id: _id, ...p }) => p),
      total: achados.length,
      orientacao: achados.length
        ? "Informe só o que está aqui. O valor é da instalação; a licença é do cliente."
        : "Este programa não está na lista. Não diga que a empresa instala nem prometa que vai conseguir: diga que a equipe vai verificar.",
    };
  },
};
