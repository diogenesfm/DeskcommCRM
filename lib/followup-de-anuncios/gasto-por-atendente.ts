/**
 * O GASTO DA AUDITORIA POR ATENDENTE — a conta, sem banco.
 *
 * `llm_calls` não guarda o atendente auditado, e `auditorias_de_atendimento` não
 * guarda a chamada. O que liga as duas é o contato: a chamada da auditoria grava
 * `contact_id`, e a auditoria é inserida logo depois dela, na mesma volta do laço
 * de `rodarAuditoria`. Então cada auditoria fica com a ÚLTIMA chamada do mesmo
 * contato antes dela, uma para uma.
 *
 * O que não casa (chamada anterior a esse registro, avaliação que falhou) sai como
 * "não identificado". Nunca é rateado entre as pessoas.
 */

/** Entre a resposta do modelo e o insert da auditoria não há outra chamada de IA. */
export const FOLGA_MS = 2 * 60_000;

export interface ChamadaDaAuditoria {
  contact_id: string | null;
  created_at: string;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_cents: number | null;
}

export interface AuditoriaDoGasto {
  contact_id: string | null;
  created_at: string;
  atendente_user_id: string | null;
  /** `agente` = conversa só do agente de IA. Nulo é auditoria antiga, de pessoa. */
  autor: string | null;
}

export interface GastoDoAtendente {
  tipo: "pessoa" | "agente" | "nao_identificado";
  user_id: string | null;
  chamadas: number;
  /** Chamadas sem custo gravado: a soma está incompleta. */
  sem_custo: number;
  input_tokens: number;
  output_tokens: number;
  custo_cents: number;
}

const ORDEM = { pessoa: 0, agente: 1, nao_identificado: 2 } as const;

export function gastoPorAtendente(
  chamadas: readonly ChamadaDaAuditoria[],
  auditorias: readonly AuditoriaDoGasto[],
): GastoDoAtendente[] {
  const porContato = new Map<string, { em: number; indice: number }[]>();
  chamadas.forEach((c, indice) => {
    if (!c.contact_id) return;
    const lista = porContato.get(c.contact_id) ?? [];
    lista.push({ em: Date.parse(c.created_at), indice });
    porContato.set(c.contact_id, lista);
  });
  for (const lista of porContato.values()) lista.sort((a, b) => a.em - b.em);

  const donoDaChamada = new Map<number, AuditoriaDoGasto>();
  const emOrdem = [...auditorias].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const a of emOrdem) {
    const em = Date.parse(a.created_at);
    const chamada = (a.contact_id ? (porContato.get(a.contact_id) ?? []) : []).findLast(
      (c) => c.em <= em && em - c.em <= FOLGA_MS,
    );
    if (chamada && !donoDaChamada.has(chamada.indice)) donoDaChamada.set(chamada.indice, a);
  }

  const linhas = new Map<string, GastoDoAtendente>();
  chamadas.forEach((c, indice) => {
    const dono = donoDaChamada.get(indice);
    const tipo = dono?.autor === "agente" ? "agente" : dono?.atendente_user_id ? "pessoa" : "nao_identificado";
    const user_id = tipo === "pessoa" ? dono!.atendente_user_id : null;
    const chave = `${tipo}:${user_id}`;
    const linha = linhas.get(chave) ?? {
      tipo,
      user_id,
      chamadas: 0,
      sem_custo: 0,
      input_tokens: 0,
      output_tokens: 0,
      custo_cents: 0,
    };
    linha.chamadas += 1;
    if (c.cost_cents === null) linha.sem_custo += 1;
    linha.input_tokens += c.input_tokens ?? 0;
    linha.output_tokens += c.output_tokens ?? 0;
    linha.custo_cents += Number(c.cost_cents ?? 0);
    linhas.set(chave, linha);
  });
  return [...linhas.values()].sort((a, b) => ORDEM[a.tipo] - ORDEM[b.tipo] || b.custo_cents - a.custo_cents);
}
