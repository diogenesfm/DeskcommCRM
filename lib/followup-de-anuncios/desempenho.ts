/**
 * A nota da auditoria por atendente, para a tela Desempenho (etapa 2 do desenho
 * da auditoria com playbook, spec followup-de-anuncios §3.2).
 *
 * Função pura: recebe as linhas de `auditorias_de_atendimento` e agrupa. A nota
 * que vale é a revisada pelo gerente quando existe; senão a final (0 a 100);
 * auditoria anterior à 9637 só tem a nota de 0 a 10, que vira ×10.
 *
 * O agente de IA é uma linha à parte (`agente: true`), nunca somado a uma pessoa.
 * Conversa sem atendente identificado fica em `user_id: null`.
 */
import { faixaDaNota, type Faixa } from "./criterios";

export interface LinhaDeNota {
  atendente_user_id: string | null;
  autor: string | null;
  nota: number;
  nota_final: number | null;
  nota_revisada: number | null;
}

export interface NotaDoAtendente {
  user_id: string | null;
  agente: boolean;
  auditados: number;
  /** Média de 0 a 100, com uma casa. */
  media: number;
  bom: number;
  regular: number;
  ruim: number;
}

export function notaQueVale(l: LinhaDeNota): number {
  return l.nota_revisada ?? l.nota_final ?? l.nota * 10;
}

export function notasPorAtendente(linhas: readonly LinhaDeNota[]): NotaDoAtendente[] {
  const grupos = new Map<string, { user_id: string | null; agente: boolean; soma: number; n: number } & Record<Faixa, number>>();
  for (const l of linhas) {
    const agente = l.autor === "agente";
    const chave = agente ? "agente" : (l.atendente_user_id ?? "sem_atendente");
    const g = grupos.get(chave) ?? {
      user_id: agente ? null : l.atendente_user_id,
      agente,
      soma: 0,
      n: 0,
      bom: 0,
      regular: 0,
      ruim: 0,
    };
    const nota = notaQueVale(l);
    g.soma += nota;
    g.n++;
    g[faixaDaNota(nota)]++;
    grupos.set(chave, g);
  }
  return [...grupos.values()]
    .map((g) => ({
      user_id: g.user_id,
      agente: g.agente,
      auditados: g.n,
      media: Math.round((g.soma / g.n) * 10) / 10,
      bom: g.bom,
      regular: g.regular,
      ruim: g.ruim,
    }))
    .sort((a, b) => Number(a.agente) - Number(b.agente) || b.media - a.media);
}

/** Segunda-feira (aaaa-mm-dd) da semana de uma data aaaa-mm-dd: a chave `semana` da auditoria. */
export function segundaDaSemana(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  const recuo = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - recuo);
  return d.toISOString().slice(0, 10);
}
