/**
 * O horário comercial da empresa e o tempo contado só dentro dele.
 *
 * Guardado em `organizations.settings.horario_comercial` e editado em
 * Configurações › Atendimento. Sem configuração, `lerHorarioComercial` devolve
 * `null` e quem mede diz que falta configurar: nunca inventa um expediente.
 *
 * Feriado: só o nacional brasileiro, pela régua que já existe
 * (`ehFeriadoNacionalNoFuso`). Não há segunda lista de datas aqui.
 * Recesso e férias coletivas são da empresa: ficam em `periodos_fechados`.
 */
import { z } from "zod";

import { ehFeriadoNacionalNoFuso } from "@/lib/agent-engine/agent/feriado-nacional";
import { instanteDe } from "@/lib/agenda/fuso";
import { dataIsoNoFuso } from "@/lib/propostas/data-no-fuso";

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

const expedienteSchema = z
  .object({ abre: z.string().regex(HORA), fecha: z.string().regex(HORA) })
  .refine((e) => e.abre < e.fecha, { message: "O fechamento precisa ser depois da abertura." });

const DATA = /^\d{4}-\d{2}-\d{2}$/;
/** A data existe no calendário: 2026-02-30 não passa. */
const dataSchema = z.string().refine((d) => {
  if (!DATA.test(d)) return false;
  const lida = new Date(`${d}T12:00:00Z`);
  return !Number.isNaN(lida.getTime()) && lida.toISOString().slice(0, 10) === d;
});

/** Dias inteiros fechados, com o primeiro e o último incluídos. */
const periodoFechadoSchema = z
  .object({ de: dataSchema, ate: dataSchema })
  .refine((p) => p.de <= p.ate, { message: "O último dia não pode vir antes do primeiro." });

export type PeriodoFechado = z.infer<typeof periodoFechadoSchema>;

export const horarioComercialSchema = z
  .object({
    /** Índice = dia da semana, domingo 0. `null` = fechado. */
    dias: z.array(expedienteSchema.nullable()).length(7),
    fecha_em_feriado: z.boolean(),
    /** Recesso, férias coletivas. Ausente = nenhum. */
    periodos_fechados: z.array(periodoFechadoSchema).max(50).optional(),
    meta_minutos: z.number().int().min(1).max(1440),
  })
  .refine((h) => h.dias.some(Boolean), { message: "Escolha pelo menos um dia aberto.", path: ["dias"] });

export type HorarioComercial = z.infer<typeof horarioComercialSchema>;

/** Lê a opção de `organizations.settings`. Ausente ou inválida → `null`. */
export function lerHorarioComercial(settings: unknown): HorarioComercial | null {
  const bruto = (settings as { horario_comercial?: unknown } | null | undefined)?.horario_comercial;
  const lido = horarioComercialSchema.safeParse(bruto);
  return lido.success ? lido.data : null;
}

/** O expediente de um dia, em instantes: aberto em `[abre, fecha)`. */
interface Expediente {
  abre: number;
  fecha: number;
}

const MS_POR_DIA = 86_400_000;
/** Teto da varredura dia a dia: uma espera maior que isto já disse o que tinha a dizer. */
const MAXIMO_DE_DIAS = 400;

/**
 * O relógio do expediente de uma empresa. Guarda os dias já calculados: a
 * mesma tela pergunta milhares de vezes pelos mesmos noventa dias.
 */
export class RelogioComercial {
  private readonly memoria = new Map<string, Expediente | null>();

  constructor(
    readonly horario: HorarioComercial,
    private readonly fuso: string,
  ) {}

  private expediente(dia: string): Expediente | null {
    const guardado = this.memoria.get(dia);
    if (guardado !== undefined) return guardado;
    const meioDia = new Date(`${dia}T12:00:00Z`);
    const regra = this.horario.dias[meioDia.getUTCDay()] ?? null;
    let valor: Expediente | null = null;
    const emRecesso = this.horario.periodos_fechados?.some((p) => p.de <= dia && dia <= p.ate) ?? false;
    if (regra && !emRecesso) {
      const [ano, mes, d] = dia.split("-").map(Number) as [number, number, number];
      const instante = (hhmm: string) => {
        const [hora, minuto] = hhmm.split(":").map(Number);
        return instanteDe({ ano, mes, dia: d, hora, minuto }, this.fuso);
      };
      const abre = instante(regra.abre);
      const fechado = this.horario.fecha_em_feriado && ehFeriadoNacionalNoFuso(abre, this.fuso);
      if (!fechado) valor = { abre: abre.getTime(), fecha: instante(regra.fecha).getTime() };
    }
    this.memoria.set(dia, valor);
    return valor;
  }

  aberto(instante: number): boolean {
    const e = this.expediente(dataIsoNoFuso(new Date(instante), this.fuso));
    return e !== null && instante >= e.abre && instante < e.fecha;
  }

  /** Abertura e fechamento do dia em que o instante cai. `null` = fechado o dia todo. */
  expedienteDe(instante: number): { abre: number; fecha: number } | null {
    return this.expediente(dataIsoNoFuso(new Date(instante), this.fuso));
  }

  /** O próprio instante, se cair no expediente; senão, a abertura seguinte. */
  noExpediente(instante: number): number {
    let cursor = Date.parse(`${dataIsoNoFuso(new Date(instante), this.fuso)}T12:00:00Z`);
    for (let i = 0; i < MAXIMO_DE_DIAS; i++) {
      const e = this.expediente(new Date(cursor).toISOString().slice(0, 10));
      if (e && instante < e.fecha) return Math.max(instante, e.abre);
      cursor += MS_POR_DIA;
    }
    return instante;
  }

  /** Segundos de expediente entre os dois instantes. */
  segundosAbertos(inicio: number, fim: number): number {
    if (fim <= inicio) return 0;
    let cursor = Date.parse(`${dataIsoNoFuso(new Date(inicio), this.fuso)}T12:00:00Z`);
    const ultimo = dataIsoNoFuso(new Date(fim), this.fuso);
    let total = 0;
    for (let i = 0; i < MAXIMO_DE_DIAS; i++) {
      const dia = new Date(cursor).toISOString().slice(0, 10);
      if (dia > ultimo) break;
      const e = this.expediente(dia);
      if (e) total += Math.max(0, Math.min(fim, e.fecha) - Math.max(inicio, e.abre));
      cursor += MS_POR_DIA;
    }
    return Math.round(total / 1000);
  }
}
