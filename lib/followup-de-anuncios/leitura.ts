/**
 * A leitura da mensagem da EQUIPE (docs/specs/followup-de-anuncios.md, seção 2).
 *
 * Regra pura, sem banco: recebe o texto que a equipe mandou e devolve o que ele
 * diz sobre a situação do contato — orçamento enviado, consulta agendada ou
 * pagamento confirmado —, ou nada. Quem grava é `situacao.ts`, com a precedência
 * (pessoa vence leitura; a leitura só avança).
 *
 * Só a mensagem da equipe é lida. O texto do cliente é conteúdo não confiável e
 * não muda a situação: um cliente que escreve "pagamento confirmado" não fecha
 * venda nenhuma.
 */
import type { Situacao } from "./vocabulario";

export interface LeituraDaMensagem {
  situacao: Extract<Situacao, "orcamento_enviado" | "agendou" | "fechou">;
  /** O primeiro valor em centavos (orçamento ou venda). */
  valorCents: number | null;
  /** Os valores como a equipe escreveu, juntos com "ou" (só no orçamento). */
  valorTexto: string | null;
  /** A data e hora da consulta, quando a mensagem é de agendamento. */
  consultaEm: Date | null;
}

const VALOR = /R\$\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?/gi;

/** "R$ 1.800" → 180000; "R$1.581,84" → 158184. */
export function valoresEmCentavos(texto: string): number[] {
  const valores: number[] = [];
  for (const m of texto.matchAll(VALOR)) {
    const inteiro = Number(m[1]!.replace(/\./g, ""));
    const centavos = m[2] ? Number(m[2].padEnd(2, "0")) : 0;
    const total = inteiro * 100 + centavos;
    if (Number.isFinite(total) && total > 0 && total < 10_000_000_00) valores.push(total);
  }
  return valores;
}

export function formatarReais(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

const PAGAMENTO = /\b(pagamento|pedido|compra|pix)\b[^.!?\n]{0,30}?\b(confirmad[oa]|recebid[oa]|aprovad[oa])\b/i;
const AGENDAMENTO = /\b(agendad[oa]s?|agendei|agendamos|marcad[oa]s?|marquei|reservad[oa]s?|reservei|confirmad[oa] para)\b/i;
const PERGUNTA_DE_AGENDA = /\b(podemos|posso|quer|gostaria|consegue|fica bom|qual|prefere|tem disponibilidade)\b[^?]*\?/i;
const DATA_DD_MM = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/;
const HORA = /\b(?:às|as|a partir das|para as)?\s*(\d{1,2})(?:h(\d{2})?|:(\d{2}))\b/i;
const DIAS_DA_SEMANA: Record<string, number> = {
  domingo: 0,
  segunda: 1,
  "terça": 2,
  terca: 2,
  quarta: 3,
  quinta: 4,
  sexta: 5,
  "sábado": 6,
  sabado: 6,
};

interface Partes {
  ano: number;
  mes: number;
  dia: number;
  diaDaSemana: number;
}

function partesNoFuso(instante: Date, tz: string): Partes {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(instante);
  const v = (t: string) => f.find((p) => p.type === t)?.value ?? "";
  const semana = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(v("weekday"));
  return { ano: Number(v("year")), mes: Number(v("month")), dia: Number(v("day")), diaDaSemana: semana };
}

/** O instante de uma data e hora de parede no fuso `tz`. */
export function instanteNoFuso(ano: number, mes: number, dia: number, hora: number, minuto: number, tz: string): Date {
  const alvo = Date.UTC(ano, mes - 1, dia, hora, minuto);
  let palpite = alvo;
  for (let i = 0; i < 2; i++) {
    const f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(palpite));
    const v = (t: string) => Number(f.find((p) => p.type === t)?.value ?? "0");
    const parede = Date.UTC(v("year"), v("month") - 1, v("day"), v("hour"), v("minute"));
    palpite += alvo - parede;
  }
  return new Date(palpite);
}

function somarDias(p: Partes, dias: number): Partes {
  const d = new Date(Date.UTC(p.ano, p.mes - 1, p.dia + dias));
  return { ano: d.getUTCFullYear(), mes: d.getUTCMonth() + 1, dia: d.getUTCDate(), diaDaSemana: d.getUTCDay() };
}

/** A data mencionada no texto, em relação a `agora` no fuso da empresa. */
function dataMencionada(texto: string, agora: Date, tz: string): Partes | null {
  const hoje = partesNoFuso(agora, tz);
  const ddmm = texto.match(DATA_DD_MM);
  if (ddmm) {
    const dia = Number(ddmm[1]);
    const mes = Number(ddmm[2]);
    if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return null;
    let ano = ddmm[3] ? Number(ddmm[3].length === 2 ? `20${ddmm[3]}` : ddmm[3]) : hoje.ano;
    // Sem ano e já passada há mais de dois meses: é do ano que vem (dezembro falando de janeiro).
    if (!ddmm[3] && (mes < hoje.mes - 2 || (mes === hoje.mes - 2 && dia < hoje.dia))) ano += 1;
    return { ano, mes, dia, diaDaSemana: -1 };
  }
  const baixo = texto.toLowerCase();
  // O `\b` do JavaScript não trata "ã" e "á" como letra, então a borda da palavra usa \p{L}.
  const palavra = (p: string) => new RegExp(`(?<!\\p{L})${p}(?!\\p{L})`, "u").test(baixo);
  if (palavra("depois de amanh[ãa]")) return somarDias(hoje, 2);
  if (palavra("amanh[ãa]")) return somarDias(hoje, 1);
  if (palavra("hoje")) return hoje;
  for (const [nome, numero] of Object.entries(DIAS_DA_SEMANA)) {
    if (palavra(`${nome}(-feira)?`)) {
      const faltam = (numero - hoje.diaDaSemana + 7) % 7 || 7;
      return somarDias(hoje, faltam);
    }
  }
  return null;
}

function horaMencionada(texto: string): { hora: number; minuto: number } | null {
  const m = texto.match(HORA);
  if (!m) return null;
  const hora = Number(m[1]);
  const minuto = Number(m[2] ?? m[3] ?? "0");
  if (hora > 23 || minuto > 59) return null;
  return { hora, minuto };
}

/**
 * O que a mensagem da equipe diz sobre a situação. `agora` e `tz` resolvem
 * "amanhã" e "quinta" para uma data.
 */
export function lerMensagemDaEquipe(texto: string | null | undefined, agora: Date, tz: string): LeituraDaMensagem | null {
  const t = (texto ?? "").replace(/\s+/g, " ").trim();
  if (t.length < 4) return null;
  const valores = valoresEmCentavos(t);

  if (PAGAMENTO.test(t)) {
    return { situacao: "fechou", valorCents: valores[0] ?? null, valorTexto: null, consultaEm: null };
  }

  // "Podemos agendar para quinta às 15h?" é proposta, não agendamento: só
  // conta quando a frase afirma, e não quando pergunta.
  if (AGENDAMENTO.test(t) && !PERGUNTA_DE_AGENDA.test(t)) {
    const data = dataMencionada(t, agora, tz);
    const hora = horaMencionada(t);
    if (data && hora) {
      return {
        situacao: "agendou",
        valorCents: null,
        valorTexto: null,
        consultaEm: instanteNoFuso(data.ano, data.mes, data.dia, hora.hora, hora.minuto, tz),
      };
    }
  }

  if (valores.length) {
    const texto = valores.slice(0, 2).map(formatarReais).join(" ou ");
    return { situacao: "orcamento_enviado", valorCents: valores[0]!, valorTexto: texto, consultaEm: null };
  }
  return null;
}
