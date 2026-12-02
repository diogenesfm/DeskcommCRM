/**
 * "Gerar com o Claude" no Novo aviso (docs/specs/avisos-e-relatorios-da-equipe.md, seção 3).
 *
 * O dono escreve o que quer dizer ("lembrar a equipe da reunião de amanhã às 9h,
 * levar os números da semana") e o modelo devolve o texto do aviso, pela
 * ferramenta `escrever_aviso`, para o dono revisar. Nada é agendado aqui.
 *
 * O modelo e a chave são os da organização para o ponto `aviso_equipe_rascunho`
 * (IA › Provedores), com o custo em `llm_calls` e o teto do orçamento.
 */
import { z } from "zod";
import type pg from "pg";
import { tool, type ModelMessage, runModelCall, type LlmEdgeConfig } from "@/lib/agent-engine/edge/llm/run-model-call";

export const TONS_DO_AVISO = ["direto", "cordial", "animado", "formal"] as const;
export type TomDoAviso = (typeof TONS_DO_AVISO)[number];

export const pedidoDeRascunhoSchema = z.object({
  pedido: z.string().trim().min(3, "pedido_curto").max(2000),
  tom: z.enum(TONS_DO_AVISO).default("cordial"),
  membros: z.array(z.uuid()).max(50).default([]),
});

const respostaShape = {
  texto: z
    .string()
    .min(1)
    .max(4096)
    .describe("O aviso pronto para enviar pelo WhatsApp, em português do Brasil."),
};

const DESCRICAO_DO_TOM: Record<TomDoAviso, string> = {
  direto: "direto e curto, sem rodeios",
  cordial: "cordial e próximo, como um gestor que conhece a equipe",
  animado: "animado e motivador, com alguns emojis",
  formal: "formal e respeitoso",
};

export interface DestinatarioDoRascunho {
  nome: string;
  funcao: string | null;
  empresa: string | null;
}

/**
 * O texto que vai ao modelo. Os destinatários entram só com nome, função e
 * empresa: o telefone nunca sai do CRM.
 */
export function montarPedido(pedido: string, tom: TomDoAviso, destinatarios: DestinatarioDoRascunho[]): string {
  const linhas = [
    `Pedido do dono: ${pedido}`,
    `Tom: ${DESCRICAO_DO_TOM[tom]}.`,
  ];
  if (destinatarios.length) {
    linhas.push(
      "",
      "Quem vai receber (cada pessoa recebe a própria mensagem):",
      ...destinatarios.map((d) => `- ${d.nome}${d.funcao ? `, ${d.funcao}` : ""}${d.empresa ? ` (${d.empresa})` : ""}`),
    );
  }
  return linhas.join("\n");
}

/** Markdown que o WhatsApp não entende vira a marcação dele. */
export function paraFormatacaoDoWhatsapp(texto: string): string {
  return texto
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/__(.+?)__/g, "_$1_")
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
    .trim();
}

export async function gerarRascunhoDoAviso(input: {
  pedido: string;
  tom: TomDoAviso;
  destinatarios: DestinatarioDoRascunho[];
  pool: pg.Pool;
  cfg: LlmEdgeConfig;
  tenantId: string;
}): Promise<string | null> {
  const messages: ModelMessage[] = [{ role: "user", content: montarPedido(input.pedido, input.tom, input.destinatarios) }];
  const { result } = await runModelCall(input.pool, input.cfg, {
    tenantId: input.tenantId,
    purpose: "aviso_equipe_rascunho",
    system:
      "Você escreve avisos curtos que um dono de empresa manda para a própria equipe pelo WhatsApp: " +
      "lembretes de tarefas, compromissos, metas do dia e recados. Responda chamando a ferramenta escrever_aviso. " +
      "Regras: (1) português do Brasil, frases curtas, no máximo uns 8 a 10 linhas; " +
      "(2) use a formatação do WhatsApp quando ajudar: *negrito* com um asterisco, _itálico_, listas com • ou números; nunca Markdown com ** ou #; " +
      "(3) para chamar a pessoa pelo nome, escreva {nome} (o sistema troca pelo primeiro nome de cada uma); não escreva nomes de destinatários no texto; " +
      "(4) não invente datas, horários, valores ou fatos que o pedido não trouxe; se faltar algo, deixe genérico; " +
      "(5) emojis com moderação, conforme o tom.",
    messages,
    tools: {
      escrever_aviso: tool({ inputSchema: z.object(respostaShape), execute: async (args) => args }),
    },
  });
  const chamada = result.toolCalls?.find((c) => c.toolName === "escrever_aviso");
  const parsed = z.object(respostaShape).safeParse(chamada?.input);
  if (!parsed.success) return null;
  const texto = paraFormatacaoDoWhatsapp(parsed.data.texto);
  return texto || null;
}
