/**
 * O manual do sistema e as solicitações de desenvolvimento, pelo conector
 * (docs/specs/manual-e-solicitacoes.md).
 *
 * A equipe pergunta ao assistente dela o que o CRM faz; o que não existir vira
 * solicitação numerada. Nenhuma destas ferramentas serve ao agente que atende
 * cliente: o turno não as monta (`apenasHumano` no catálogo) e o handler recusa
 * `ai_agent`, porque o papel mínimo fica abaixo do dele.
 *
 * `manual_do_sistema` é da INSTALAÇÃO e não tem `organization_id`: é o texto de
 * ajuda do produto, sem dado de cliente. As solicitações são da organização e
 * toda leitura e escrita aqui filtra por ela.
 */
import { z } from "zod";

import { ApiError } from "@/lib/api/types";

import type { McpContext, McpToolDefinition } from "../types";

function recusarAgente(ctx: McpContext): void {
  if (ctx.actor.type === "ai_agent") {
    throw new ApiError(403, "forbidden", undefined, ctx.requestId, "O manual e as solicitações são da equipe, não do agente de atendimento.");
  }
}

const searchShape = {
  busca: z.string().min(2).max(200).optional().describe("Words to look for, in Portuguese."),
  pagina: z.string().min(1).max(160).optional().describe("Exact page name, to read the whole page."),
};

interface Secao {
  arquivo: string;
  pagina: string;
  secao: string;
  texto: string;
  versao: string;
}

const falhou = (o_que: string) => ({ erro: "leitura_falhou", mensagem: `Não foi possível ${o_que} agora. Tente de novo.` });

export const crmSearchManual: McpToolDefinition<typeof searchShape> = {
  name: "crm_search_manual",
  description:
    "Reads this CRM's user manual (always current). Use it for any question about what the CRM does or how to use a screen. " +
    "Pass `busca` to find sections, `pagina` for a full page, or nothing to list the pages. " +
    "Before saying a feature is missing, try other words and check the page 'Em andamento'. Never invent screens or buttons.",
  inputSchema: searchShape,
  category: "read",
  requiresRole: "viewer",
  requiresScope: "mcp:read",
  termoBuscado: (input) => input.busca ?? null,
  motivoDoVazio: (r) => ((r as { secoes?: unknown[] }).secoes?.length === 0 ? "nao_encontrado_no_manual" : null),
  handler: async (input, ctx) => {
    recusarAgente(ctx);
    if (input.pagina) {
      const { data, error } = await ctx.supabase
        .from("manual_do_sistema")
        .select("arquivo, pagina, secao, texto, versao")
        .eq("pagina", input.pagina)
        .order("ordem_secao", { ascending: true })
        .limit(200);
      if (error) return falhou("ler o manual");
      const linhas = (data ?? []) as Secao[];
      if (linhas.length) {
        return {
          pagina: input.pagina,
          arquivo: linhas[0]!.arquivo,
          versao: linhas[0]!.versao,
          secoes: linhas.map(({ secao, texto }) => ({ secao, texto })),
        };
      }
    }
    const busca = input.busca ?? input.pagina;
    if (busca) {
      const { data, error } = await ctx.supabase.rpc("fn_buscar_no_manual", { p_busca: busca, p_limite: 5 });
      if (error) return falhou("buscar no manual");
      return { busca, secoes: (data ?? []) as Secao[] };
    }
    const { data, error } = await ctx.supabase
      .from("manual_do_sistema")
      .select("arquivo, pagina, versao")
      .eq("ordem_secao", 0)
      .order("ordem_pagina", { ascending: true })
      .limit(500);
    if (error) return falhou("listar o manual");
    return { paginas: data ?? [] };
  },
};

const createShape = {
  tipo: z.enum(["recurso", "melhoria", "erro"]),
  titulo: z.string().trim().min(3).max(160),
  descricao: z.string().trim().min(10).max(4000).describe("What the person needs, or the steps that lead to the bug."),
  como_e_hoje: z.string().trim().max(2000).optional().describe("How it is done today, or what happened (error message)."),
  como_deveria: z.string().trim().max(2000).optional().describe("How it should work."),
  area: z.string().trim().max(120).optional().describe("Screen or part of the CRM."),
  urgencia: z.enum(["baixa", "media", "alta"]).optional(),
};

export const crmCreateDevRequest: McpToolDefinition<typeof createShape> = {
  name: "crm_create_dev_request",
  description:
    "Records a request to the people who develop this CRM: a missing feature (`recurso`), an improvement (`melhoria`) or a bug (`erro`). " +
    "First search the manual and the existing requests. Ask at most three short questions, show the text and create it only after the person agrees. " +
    "Write in Portuguese. Never include customer or patient names, phones, messages, health data or passwords.",
  inputSchema: createShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  // O texto já mora na própria tabela; a auditoria guarda só o que aconteceu.
  redigirParaAuditoria: (args) => ({ tipo: args.tipo, urgencia: args.urgencia }),
  handler: async (input, ctx) => {
    recusarAgente(ctx);
    const { data: token } = await ctx.supabase
      .from("api_tokens")
      .select("created_by")
      .eq("organization_id", ctx.organizationId)
      .eq("id", ctx.apiTokenId)
      .maybeSingle();
    const { data, error } = await ctx.supabase
      .from("solicitacoes_de_desenvolvimento")
      .insert({
        organization_id: ctx.organizationId,
        tipo: input.tipo,
        titulo: input.titulo,
        descricao: input.descricao,
        como_e_hoje: input.como_e_hoje || null,
        como_deveria: input.como_deveria || null,
        area: input.area || null,
        urgencia: input.urgencia ?? "media",
        solicitado_por: (token as { created_by: string | null } | null)?.created_by ?? null,
      })
      .select("numero, titulo, situacao")
      .single();
    if (error || !data) {
      return { erro: "nao_registrada", mensagem: "A solicitação não foi registrada. Tente de novo." };
    }
    return { solicitacao: data };
  },
};

const ABERTAS = ["nova", "em_analise", "em_construcao"] as const;

const listShape = {
  numero: z.number().int().positive().optional().describe("Only this request, whatever its status."),
  incluir_encerradas: z.boolean().optional().describe("Also the published and declined ones."),
};

export const crmListDevRequests: McpToolDefinition<typeof listShape> = {
  name: "crm_list_dev_requests",
  description:
    "Lists the development requests of this company and their status: nova, em_analise, em_construcao, publicada (with `versao`) or recusada (with `resposta`). " +
    "Use it to answer how a request is going and to avoid duplicates.",
  inputSchema: listShape,
  category: "read",
  requiresRole: "viewer",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    recusarAgente(ctx);
    let q = ctx.supabase
      .from("solicitacoes_de_desenvolvimento")
      .select(
        "numero, tipo, titulo, descricao, como_e_hoje, como_deveria, area, urgencia, situacao, resposta, versao, created_at, updated_at",
      )
      .eq("organization_id", ctx.organizationId)
      .order("numero", { ascending: false })
      .limit(50);
    if (input.numero) q = q.eq("numero", input.numero);
    else if (!input.incluir_encerradas) q = q.in("situacao", [...ABERTAS]);
    const { data, error } = await q;
    if (error) return falhou("ler as solicitações");
    return { solicitacoes: data ?? [] };
  },
};
