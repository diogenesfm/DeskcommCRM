/**
 * As esperas de uma conversa: quanto o cliente aguardou por uma PESSOA, contado
 * só no horário comercial. É a única régua de tempo de resposta do painel
 * "Atendimento" e do critério de tempo da auditoria.
 *
 * - A espera começa na primeira mensagem do cliente que chegou DENTRO do
 *   expediente e termina na resposta de uma pessoa (CRM ou celular).
 * - Sequência que chegou inteira fora do expediente não entra no tempo de
 *   resposta: é contada à parte (`fora`).
 * - Se o agente de IA respondeu antes, a espera sai da conta da equipe.
 * - Mensagem automática ou do sistema não responde ninguém: quem monta a lista
 *   não a inclui.
 */
import { mediana } from "@/lib/metrics/mediana-e-recorte-por-etiqueta";

import type { RelogioComercial } from "./horario";

export type QuemFalou = "cliente" | "pessoa" | "ia";

export interface Fala {
  em: number;
  quem: QuemFalou;
  user: string | null;
}

/** Silêncio que faz a próxima mensagem do cliente abrir um novo atendimento. */
export const SILENCIO_DE_NOVO_ATENDIMENTO_MS = 12 * 3_600_000;
/** A primeira hora de expediente, para o que chegou com a empresa fechada. */
export const PRIMEIRA_HORA_SEGUNDOS = 3600;

export interface Espera {
  /** Primeira mensagem do cliente na sequência, dentro ou fora do expediente. */
  chegou: number;
  /** Primeira mensagem dentro do expediente. `null` = chegou inteira fora. */
  inicio: number | null;
  fim: number | null;
  respondeu: "pessoa" | "ia" | null;
  user: string | null;
  /** É a abertura de um atendimento, e não a continuação de um. */
  nova: boolean;
  /** Segundos de expediente desde `inicio` até a resposta (ou até agora). */
  segundos: number | null;
  /** A sequência começou com a empresa fechada. */
  fora: boolean;
  /** Começou fora e passou da primeira hora de expediente sem resposta. */
  passouDaPrimeiraHora: boolean;
}

export function esperas(falas: Fala[], relogio: RelogioComercial, agora: number): Espera[] {
  const saida: Espera[] = [];
  let chegou: number | null = null;
  let inicio: number | null = null;
  let nova = false;
  let anterior: number | null = null;

  const fechar = (fim: number | null, respondeu: Espera["respondeu"], user: string | null) => {
    if (chegou === null) return;
    const ate = fim ?? agora;
    const fora = !relogio.aberto(chegou);
    saida.push({
      chegou,
      inicio,
      fim,
      respondeu,
      user,
      nova,
      segundos: inicio === null ? null : relogio.segundosAbertos(inicio, ate),
      fora,
      passouDaPrimeiraHora: fora && relogio.segundosAbertos(chegou, ate) > PRIMEIRA_HORA_SEGUNDOS,
    });
    chegou = null;
    inicio = null;
  };

  for (const f of [...falas].sort((a, b) => a.em - b.em)) {
    if (f.quem === "cliente") {
      if (chegou === null) {
        chegou = f.em;
        nova = anterior === null || f.em - anterior >= SILENCIO_DE_NOVO_ATENDIMENTO_MS;
      }
      if (inicio === null && relogio.aberto(f.em)) inicio = f.em;
    } else {
      fechar(f.em, f.quem, f.user);
    }
    anterior = f.em;
  }
  fechar(null, null, null);
  return saida;
}

export interface ConversaMedida {
  dono: string | null;
  /** Conversa ainda em atendimento (não encerrada). */
  aberta: boolean;
  falas: Fala[];
}

export interface TempoResumido {
  /** Esperas que contam para a meta: respondidas + abertas que já passaram dela. */
  total: number;
  na_meta: number;
  /** Só das respondidas. `null` = nada medido, nunca zero. */
  mediana_segundos: number | null;
}

export interface AtendimentoDaPessoa {
  user_id: string | null;
  primeira: TempoResumido;
  seguintes: TempoResumido;
  sem_resposta: number;
}

export interface ResumoDoAtendimento {
  primeira: TempoResumido;
  seguintes: TempoResumido;
  respondidas_pela_ia: number;
  fora_do_horario: { recebidas: number; passaram_da_primeira_hora: number };
  agora: {
    sem_resposta: number;
    acima_da_meta: number;
    maior_espera_segundos: number | null;
    /** Chegaram com a empresa fechada e seguem sem resposta após 1 h de expediente. */
    fora_do_horario_sem_resposta: number;
  };
  atendentes: AtendimentoDaPessoa[];
}

class Tempo {
  private readonly respondidas: number[] = [];
  private vencidas = 0;

  somar(e: Espera, metaSegundos: number): void {
    if (e.segundos === null) return;
    if (e.respondeu === "pessoa") this.respondidas.push(e.segundos);
    else if (e.respondeu === null && e.segundos > metaSegundos) this.vencidas++;
  }

  resumo(metaSegundos: number): TempoResumido {
    return {
      total: this.respondidas.length + this.vencidas,
      na_meta: this.respondidas.filter((s) => s <= metaSegundos).length,
      mediana_segundos: this.respondidas.length ? Math.round(mediana(this.respondidas) ?? 0) : null,
    };
  }
}

/**
 * O resumo do período. `conversas` traz as falas da janela (com uma folga antes,
 * para reconhecer o silêncio); `pendentes`, as conversas abertas cuja última
 * fala é do cliente, de qualquer data recente.
 *
 * A espera pertence a quem respondeu; sem esse nome (celular) ou sem resposta,
 * ao responsável pela conversa.
 */
export function resumirAtendimento(entrada: {
  conversas: ConversaMedida[];
  pendentes: ConversaMedida[];
  relogio: RelogioComercial;
  de: number;
  ate: number;
  agora: number;
  dono: string | null;
}): ResumoDoAtendimento {
  const { relogio, de, ate, agora, dono } = entrada;
  const meta = relogio.horario.meta_minutos * 60;
  const primeira = new Tempo();
  const seguintes = new Tempo();
  const pessoas = new Map<string | null, { primeira: Tempo; seguintes: Tempo; sem_resposta: number }>();
  const pessoa = (id: string | null) => {
    let p = pessoas.get(id);
    if (!p) pessoas.set(id, (p = { primeira: new Tempo(), seguintes: new Tempo(), sem_resposta: 0 }));
    return p;
  };

  let pelaIa = 0;
  const fora = { recebidas: 0, passaram_da_primeira_hora: 0 };
  for (const c of entrada.conversas) {
    for (const e of esperas(c.falas, relogio, agora)) {
      if (e.chegou < de || e.chegou >= ate) continue;
      // Conversa encerrada sem resposta ("ok, obrigado") não é espera de ninguém.
      if (e.respondeu === null && !c.aberta) continue;
      const quem = e.user ?? c.dono;
      if (dono && quem !== dono) continue;
      if (e.respondeu === "ia") {
        pelaIa++;
        continue;
      }
      if (e.fora) {
        fora.recebidas++;
        if (e.passouDaPrimeiraHora) fora.passaram_da_primeira_hora++;
      }
      if (e.inicio === null) continue;
      const p = pessoa(quem);
      (e.nova ? primeira : seguintes).somar(e, meta);
      (e.nova ? p.primeira : p.seguintes).somar(e, meta);
    }
  }

  const instante: ResumoDoAtendimento["agora"] = {
    sem_resposta: 0,
    acima_da_meta: 0,
    maior_espera_segundos: null,
    fora_do_horario_sem_resposta: 0,
  };
  for (const c of entrada.pendentes) {
    if (dono && c.dono !== dono) continue;
    const e = esperas(c.falas, relogio, agora).at(-1);
    if (!e || e.respondeu !== null) continue;
    if (e.fora && e.passouDaPrimeiraHora) instante.fora_do_horario_sem_resposta++;
    if (e.segundos === null) continue;
    instante.sem_resposta++;
    if (e.segundos > meta) instante.acima_da_meta++;
    instante.maior_espera_segundos = Math.max(instante.maior_espera_segundos ?? 0, e.segundos);
    pessoa(c.dono).sem_resposta++;
  }

  const atendentes = [...pessoas.entries()]
    .map(([user_id, p]) => ({
      user_id,
      primeira: p.primeira.resumo(meta),
      seguintes: p.seguintes.resumo(meta),
      sem_resposta: p.sem_resposta,
    }))
    .filter((a) => a.primeira.total + a.seguintes.total + a.sem_resposta > 0)
    .sort(
      (a, b) =>
        Number(a.user_id === null) - Number(b.user_id === null) ||
        b.primeira.total + b.seguintes.total - (a.primeira.total + a.seguintes.total) ||
        String(a.user_id).localeCompare(String(b.user_id)),
    );

  return {
    primeira: primeira.resumo(meta),
    seguintes: seguintes.resumo(meta),
    respondidas_pela_ia: pelaIa,
    fora_do_horario: fora,
    agora: instante,
    atendentes,
  };
}
