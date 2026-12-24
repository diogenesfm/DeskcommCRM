/**
 * CONVERSAS DIÁRIAS — as regras puras (docs/specs/conversas-diarias.md): a
 * configuração, o que a tarefa deve calcular agora, o CSV e o resumo do mês.
 * Quem lê e grava o banco é `calculo.ts`. Roda também no navegador.
 */
import { z } from "zod";

import { neutralizarFormula } from "@/lib/csv/neutralizar-formula";
import { diaAnterior, diaNoFuso, diaValido, horaCurtaNoFuso, horaNoFuso } from "@/lib/operacao/regras";

export const FONTE_DO_CRM = "CRM";
export const FONTE_IMPORTADA = "CRM antigo (Attrae)";
/** Aguardando a partir daqui ganha destaque no cartão. */
export const AGUARDANDO_EM_ALERTA = 10;
/** Quantos dias um pedido lê ou recalcula. */
export const TETO_DE_DIAS = 366;
export const TETO_DE_RECALCULO = 100;
/** Dias atrás que a tarefa ainda preenche ou fecha sozinha. */
const DIAS_QUE_A_TAREFA_COBRE = 7;

// ─── Configuração (organizations.settings.conversas_diarias) ────────────────

const ids = z.array(z.string().uuid()).max(50);

export const configuracaoSchema = z
  .object({
    ligada: z.boolean(),
    hora: z.number().int().min(0).max(23),
    etapas_followup: ids,
    etapas_fechado: ids,
    /** O número que ocupa cada coluna fixa do CSV; `null` = pelo nome da conexão. */
    caixas: z.object({ principal: z.string().uuid().nullable(), filipi: z.string().uuid().nullable() }).strict(),
  })
  .partial()
  .strict();

export interface Configuracao {
  ligada: boolean;
  hora: number;
  etapas_followup: string[];
  etapas_fechado: string[];
  caixas: { principal: string | null; filipi: string | null };
}

export const CONFIGURACAO_PADRAO: Configuracao = {
  ligada: false,
  hora: 20,
  etapas_followup: [],
  etapas_fechado: [],
  caixas: { principal: null, filipi: null },
};

/** Bloco ausente ou malformado = padrão (desligada). Nunca lança. */
export function lerConfiguracao(settings: unknown): Configuracao {
  const bloco = (settings as { conversas_diarias?: unknown } | null)?.conversas_diarias;
  const lido = configuracaoSchema.safeParse(bloco ?? {});
  return lido.success ? { ...CONFIGURACAO_PADRAO, ...lido.data } : CONFIGURACAO_PADRAO;
}

// ─── A linha do dia ─────────────────────────────────────────────────────────

export type PapelDaCaixa = "principal" | "filipi";

export const caixaSchema = z.object({
  id: z.string().nullable(),
  nome: z.string(),
  papel: z.enum(["principal", "filipi"]).nullable(),
  total: z.number().int(),
});
export type Caixa = z.infer<typeof caixaSchema>;

const n = z.number().int().nullable();

export const linhaSchema = z.object({
  dia: z.string(),
  total: z.number().int(),
  por_caixa: z.array(caixaSchema),
  pessoas: n,
  novos_no_dia: n,
  responderam_contato: n,
  ja_conhecidos: n,
  trocas_de_numero: n,
  trocas_de_para: z.array(z.object({ de: z.string(), para: z.string(), total: z.number().int() })),
  so_mensagens_nossas: n,
  aguardando_atendimento: n,
  em_followup: n,
  fechados: n,
  por_status: z.record(z.string(), z.number()).nullable(),
  por_etapa: z.array(z.object({ id: z.string(), nome: z.string(), total: z.number().int() })).nullable(),
  grupos_excluidos: n,
  equipe_excluida: n,
  instagram_manual: n,
  observacao: z.string().nullable(),
  calculado_em: z.string(),
  parcial: z.boolean(),
  fonte: z.string(),
});
export type Linha = z.infer<typeof linhaSchema>;

export const COLUNAS = Object.keys(linhaSchema.shape).join(", ");

export function papelDaCaixa(caixa: { nome: string; ids: string[] }, config: Configuracao): PapelDaCaixa | null {
  for (const papel of ["principal", "filipi"] as const) {
    const escolhida = config.caixas[papel];
    if (escolhida ? caixa.ids.includes(escolhida) : caixa.nome.toLowerCase().includes(papel)) return papel;
  }
  return null;
}

/** Soma das caixas de um papel; `null` = as que não têm papel. */
export function totalDoPapel(linha: Pick<Linha, "por_caixa">, papel: PapelDaCaixa | null): number {
  return linha.por_caixa.filter((c) => c.papel === papel).reduce((s, c) => s + c.total, 0);
}

// ─── A tarefa ───────────────────────────────────────────────────────────────

export interface LinhaGravada {
  calculado_em: string;
  parcial: boolean;
  fonte: string;
}

/**
 * Os dias que a tarefa calcula agora: os últimos 7 que faltam ou ficaram
 * parciais, e hoje, uma vez, quando já passou da hora marcada. Dia importado e
 * dia anterior ao primeiro registro da empresa ficam de fora.
 */
export function diasParaCalcular(p: {
  agora: Date;
  fuso: string;
  hora: number;
  primeiroDia: string | null;
  gravadas: ReadonlyMap<string, LinhaGravada>;
}): string[] {
  if (!p.primeiroDia) return [];
  const hoje = diaNoFuso(p.agora, p.fuso);
  const dias: string[] = [];
  let dia = hoje;
  for (let i = 0; i < DIAS_QUE_A_TAREFA_COBRE; i++) {
    dia = diaAnterior(dia);
    if (dia < p.primeiroDia) break;
    const g = p.gravadas.get(dia);
    if (!g || (g.parcial && g.fonte === FONTE_DO_CRM)) dias.unshift(dia);
  }
  if (horaNoFuso(p.agora, p.fuso) >= p.hora) {
    const g = p.gravadas.get(hoje);
    const feitaNaHora = g && horaNoFuso(new Date(g.calculado_em), p.fuso) >= p.hora;
    if (!g || (g.fonte === FONTE_DO_CRM && !feitaNaHora)) dias.push(hoje);
  }
  return dias;
}

/** Status, etapa e follow-up só existem "agora": valem para hoje e para ontem, logo após a virada. */
export function estadoAindaVale(dia: string, agora: Date, fuso: string): boolean {
  const hoje = diaNoFuso(agora, fuso);
  return dia === hoje || (dia === diaAnterior(hoje) && horaNoFuso(agora, fuso) < 3);
}

// ─── Calendário ─────────────────────────────────────────────────────────────

export const DIAS_DA_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"] as const;

export function diaDaSemana(dia: string): (typeof DIAS_DA_SEMANA)[number] {
  return DIAS_DA_SEMANA[new Date(`${dia}T00:00:00Z`).getUTCDay()]!;
}

/** Segunda a sexta. Feriado conta como dia útil: o CRM não tem calendário de feriados. */
export function ehDiaUtil(dia: string): boolean {
  const d = diaDaSemana(dia);
  return d !== "sab" && d !== "dom";
}

/** O dia útil gravado mais recente antes de `dia`. */
export function diaUtilAnterior(linhas: readonly Linha[], dia: string): Linha | null {
  return linhas.filter((l) => l.dia < dia && ehDiaUtil(l.dia)).sort((a, b) => b.dia.localeCompare(a.dia))[0] ?? null;
}

export const METRICAS_DO_MES = [
  "total",
  "novos_no_dia",
  "aguardando_atendimento",
  "em_followup",
  "fechados",
  "instagram_manual",
] as const;
export type MetricaDoMes = (typeof METRICAS_DO_MES)[number];

export interface ResumoDoMes {
  mes: string;
  dias: number;
  dias_uteis: number;
  /** `media`: só segunda a sexta. `null` = nenhum dia do mês tem o dado. */
  valores: Record<MetricaDoMes, { total: number | null; media: number | null }>;
}

/** Mês mais recente primeiro. Dia parcial fica de fora: puxaria a média para baixo. */
export function resumoPorMes(linhas: readonly Linha[]): ResumoDoMes[] {
  const meses = new Map<string, Linha[]>();
  for (const l of linhas) {
    if (l.parcial) continue;
    const mes = l.dia.slice(0, 7);
    meses.set(mes, [...(meses.get(mes) ?? []), l]);
  }
  return [...meses.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([mes, doMes]) => {
      const valores = {} as ResumoDoMes["valores"];
      for (const m of METRICAS_DO_MES) {
        const com = doMes.filter((l) => l[m] !== null);
        const uteis = com.filter((l) => ehDiaUtil(l.dia));
        const soma = (ls: Linha[]) => ls.reduce((s, l) => s + (l[m] ?? 0), 0);
        valores[m] = {
          total: com.length ? soma(com) : null,
          media: uteis.length ? soma(uteis) / uteis.length : null,
        };
      }
      return { mes, dias: doMes.length, dias_uteis: doMes.filter((l) => ehDiaUtil(l.dia)).length, valores };
    });
}

// ─── CSV ────────────────────────────────────────────────────────────────────

export const CABECALHO_DO_CSV = [
  "dia",
  "dia_semana",
  "conversas",
  "principal",
  "filipi",
  "instagram",
  "novos_no_dia",
  "aguardando_atendimento",
  "em_followup",
  "fechados",
  "hora_contagem",
  "parcial",
  "fonte",
] as const;

export function paraCsv(linhas: readonly Linha[], fuso: string): string {
  const campo = (v: string | number | null) => {
    const texto = v === null ? "" : neutralizarFormula(String(v));
    return /[",\n\r]/.test(texto) ? `"${texto.replaceAll('"', '""')}"` : texto;
  };
  const corpo = [...linhas]
    .sort((a, b) => a.dia.localeCompare(b.dia))
    .map((l) =>
      [
        l.dia,
        diaDaSemana(l.dia),
        l.total,
        totalDoPapel(l, "principal"),
        totalDoPapel(l, "filipi"),
        l.instagram_manual,
        l.novos_no_dia,
        l.aguardando_atendimento,
        l.em_followup,
        l.fechados,
        horaCurtaNoFuso(l.calculado_em, fuso),
        l.parcial ? "sim" : "nao",
        l.fonte,
      ]
        .map(campo)
        .join(","),
    );
  return [CABECALHO_DO_CSV.join(","), ...corpo].join("\n") + "\n";
}

export interface DiaImportado {
  dia: string;
  total: number;
  principal: number;
  filipi: number;
  instagram: number | null;
  novos_no_dia: number | null;
  aguardando_atendimento: number | null;
  em_followup: number | null;
  fechados: number | null;
  hora: string | null;
  parcial: boolean;
}

function celulas(linha: string, separador: string): string[] {
  const saida: string[] = [];
  let atual = "";
  let aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i]!;
    if (aspas) {
      if (c === '"' && linha[i + 1] === '"') {
        atual += '"';
        i++;
      } else if (c === '"') aspas = false;
      else atual += c;
    } else if (c === '"') aspas = true;
    else if (c === separador) {
      saida.push(atual);
      atual = "";
    } else atual += c;
  }
  return [...saida, atual].map((x) => x.trim());
}

/** Lê o mesmo CSV da exportação (vírgula, ou `;` do Excel). Um erro recusa o arquivo todo. */
export function lerCsv(texto: string, hoje: string): { ok: true; dias: DiaImportado[] } | { ok: false; erros: string[] } {
  const linhas = texto.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const primeira = linhas[0] ?? "";
  const separador = primeira.includes(";") ? ";" : ",";
  const cabecalho = celulas(primeira, separador).map((c) => c.toLowerCase());
  const faltam = ["dia", "conversas"].filter((c) => !cabecalho.includes(c));
  if (faltam.length) return { ok: false, erros: [`Faltam as colunas: ${faltam.join(", ")}.`] };
  if (linhas.length - 1 > 2000) return { ok: false, erros: ["O arquivo tem mais de 2.000 dias."] };

  const erros: string[] = [];
  const dias = new Map<string, DiaImportado>();
  linhas.slice(1).forEach((bruta, i) => {
    const valores = celulas(bruta, separador);
    const de = (coluna: string) => valores[cabecalho.indexOf(coluna)] ?? "";
    const onde = `Linha ${i + 2}`;
    const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(de("dia"));
    const dia = br ? `${br[3]}-${br[2]}-${br[1]}` : de("dia");
    if (!diaValido(dia) || dia > hoje) return void erros.push(`${onde}: dia inválido.`);
    if (dias.has(dia)) return void erros.push(`${onde}: o dia ${dia} está repetido.`);
    const numero = (coluna: string): number | null => {
      const v = de(coluna);
      if (v === "") return null;
      if (/^\d{1,6}$/.test(v)) return Number(v);
      erros.push(`${onde}: "${coluna}" não é um número inteiro.`);
      return null;
    };
    const total = numero("conversas");
    if (total === null) return void erros.push(`${onde}: falta o total de conversas.`);
    dias.set(dia, {
      dia,
      total,
      principal: numero("principal") ?? 0,
      filipi: numero("filipi") ?? 0,
      instagram: numero("instagram"),
      novos_no_dia: numero("novos_no_dia"),
      aguardando_atendimento: numero("aguardando_atendimento"),
      em_followup: numero("em_followup"),
      fechados: numero("fechados"),
      hora: /^([01]?\d|2[0-3]):[0-5]\d/.exec(de("hora_contagem"))?.[0].padStart(5, "0") ?? null,
      parcial: ["sim", "true", "1"].includes(de("parcial").toLowerCase()),
    });
  });
  if (!erros.length && !dias.size) erros.push("O arquivo não tem nenhum dia.");
  return erros.length ? { ok: false, erros: erros.slice(0, 20) } : { ok: true, dias: [...dias.values()] };
}

/** Os telefones de uma lista colada ou de um CSV de contatos: qualquer sequência discável. */
export function telefonesDoTexto(texto: string): string[] {
  const achados = new Set<string>();
  for (const pedaco of texto.split(/[\n\r,;\t"]+/)) {
    if (/[^\d\s()+.-]/.test(pedaco)) continue;
    const d = pedaco.replace(/\D/g, "").replace(/^0+/, "");
    if (d.length < 10 || d.length > 15) continue;
    achados.add(d.length <= 11 ? `55${d}` : d);
  }
  return [...achados];
}
