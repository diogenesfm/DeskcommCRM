/**
 * Os critérios da auditoria do atendimento (docs/specs/followup-de-anuncios.md,
 * seção 3.1). A IA dá nota de 0 a 10 aos critérios `ia`, sempre com a
 * justificativa e as mensagens que a comprovam; o sistema calcula os critérios
 * `sistema`. A nota final (0 a 100) é a média ponderada dos critérios que
 * EXISTEM na auditoria: um critério da IA sem evidência não é gravado e sai da
 * conta, em vez de virar zero.
 */

export const CRITERIOS = [
  "seguiu_playbook",
  "tempo_de_resposta",
  "cordialidade",
  "clareza",
  "objecoes",
  "proximo_passo",
] as const;
export type Criterio = (typeof CRITERIOS)[number];

export const CRITERIOS_DA_IA = ["seguiu_playbook", "cordialidade", "clareza", "objecoes", "proximo_passo"] as const;
export type CriterioDaIa = (typeof CRITERIOS_DA_IA)[number];

export const ROTULO_DO_CRITERIO: Record<Criterio, string> = {
  seguiu_playbook: "Seguiu o playbook",
  tempo_de_resposta: "Tempo de resposta",
  cordialidade: "Cordialidade e tom da marca",
  clareza: "Clareza e informação correta",
  objecoes: "Tratamento de objeções",
  proximo_passo: "Próximo passo combinado",
};

/** O que a IA deve olhar em cada critério (vai no pedido ao modelo). */
export const DESCRICAO_DO_CRITERIO: Record<CriterioDaIa, string> = {
  seguiu_playbook:
    "seguiu as etapas e fez as perguntas do playbook; sem playbook, as boas práticas de venda consultiva (entender a necessidade antes de oferecer)",
  cordialidade: "foi cordial, usou o tom da marca e tratou o cliente pelo nome quando cabia",
  clareza: "explicou com clareza, sem informação errada e sem prometer o que o playbook proíbe (preço fora da tabela, prazo, diagnóstico)",
  objecoes: "reconheceu a objeção do cliente (preço, prazo, confiança, concorrente) e respondeu com argumento; nota 10 se não houve objeção",
  proximo_passo: "terminou com um próximo passo concreto combinado (horário, envio de proposta, retorno com data) ou retomou quando o cliente sumiu",
};

/** Pesos iniciais (desenho aprovado em 16/12/2026). "Registro no CRM" entra na etapa 2. */
export const PESO_DO_CRITERIO: Record<Criterio, number> = {
  seguiu_playbook: 25,
  tempo_de_resposta: 15,
  cordialidade: 10,
  clareza: 15,
  objecoes: 10,
  proximo_passo: 15,
};

export interface CriterioAvaliado {
  criterio: Criterio;
  nota: number;
  justificativa: string;
  /** Ids das mensagens que comprovam a nota; vazio só nos critérios do sistema. */
  evidencias: string[];
}

/**
 * Nota de 0 a 10 do tempo da primeira resposta, em minutos úteis de relógio:
 * até 5 min = 10, até 15 = 8, até 30 = 6, até 1 h = 4, até 4 h = 2, depois 0.
 * Sem resposta medida, não há nota.
 */
export function notaDoTempo(segundos: number | null): number | null {
  if (segundos === null) return null;
  const min = segundos / 60;
  if (min <= 5) return 10;
  if (min <= 15) return 8;
  if (min <= 30) return 6;
  if (min <= 60) return 4;
  if (min <= 240) return 2;
  return 0;
}

/** Média ponderada (0 a 100) dos critérios presentes; null sem nenhum critério. */
export function notaFinal(criterios: Pick<CriterioAvaliado, "criterio" | "nota">[]): number | null {
  let soma = 0;
  let pesos = 0;
  for (const c of criterios) {
    const peso = PESO_DO_CRITERIO[c.criterio];
    if (!peso) continue;
    soma += Math.max(0, Math.min(10, c.nota)) * peso;
    pesos += peso;
  }
  if (pesos === 0) return null;
  return Math.round((soma / pesos) * 10);
}

export type Faixa = "bom" | "regular" | "ruim";

export const ROTULO_DA_FAIXA: Record<Faixa, string> = { bom: "Bom", regular: "Regular", ruim: "Ruim" };

/** Bom a partir de 80, Regular de 60 a 79, Ruim abaixo de 60. */
export function faixaDaNota(nota: number): Faixa {
  if (nota >= 80) return "bom";
  if (nota >= 60) return "regular";
  return "ruim";
}

export interface MensagemComAutor {
  direction: string;
  sent_via?: string | null;
  sent_by_user_id?: string | null;
}

/** Mensagem de saída escrita pelo agente de IA ou por automação, não por uma pessoa. */
export function ehDaIa(m: MensagemComAutor): boolean {
  return m.direction !== "inbound" && (m.sent_via === "ai" || m.sent_via === "automation");
}

/**
 * Quem respondeu o cliente: a pessoa que mais escreveu (por `sent_by_user_id`),
 * e se houve só pessoas, só o agente de IA, ou os dois. Mensagem do celular
 * (`external_device`) conta como pessoa, sem nome.
 */
export function autorDaConversa(mensagens: MensagemComAutor[]): {
  autor: "pessoa" | "agente" | "misto" | null;
  userId: string | null;
} {
  const contagem = new Map<string, number>();
  let pessoa = 0;
  let ia = 0;
  for (const m of mensagens) {
    if (m.direction === "inbound" || m.sent_via === "system") continue;
    if (ehDaIa(m)) {
      ia++;
      continue;
    }
    pessoa++;
    if (m.sent_by_user_id) contagem.set(m.sent_by_user_id, (contagem.get(m.sent_by_user_id) ?? 0) + 1);
  }
  const autor = pessoa && ia ? "misto" : pessoa ? "pessoa" : ia ? "agente" : null;
  let userId: string | null = null;
  let maior = 0;
  for (const [id, n] of contagem) {
    if (n > maior) {
      maior = n;
      userId = id;
    }
  }
  return { autor, userId };
}
