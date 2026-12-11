/**
 * O risco de bloqueio de um aviso à equipe (docs/specs/avisos-e-relatorios-da-equipe.md,
 * seção 2.1).
 *
 * O número pessoal entra por QR code, fora da API oficial da Meta. O WhatsApp
 * não publica a régua do bloqueio, mas os sinais que pesam são conhecidos:
 * muitas mensagens iguais em sequência, sempre no mesmo minuto, para muita
 * gente, com link, fora de hora e volume alto no mesmo dia. Esta função lê o
 * aviso que está sendo montado e devolve o nível e os motivos, para a tela
 * avisar ANTES de agendar. Ela não bloqueia nada: quem decide é o dono.
 *
 * Função pura e sem texto de tela: os motivos são códigos, e a frase de cada
 * um fica no componente, dentro de `t()` com texto literal.
 */

export type NivelDeRisco = "baixo" | "medio" | "alto";

export type MotivoDeRisco =
  | "muitas_pessoas"
  | "pessoas_demais"
  | "texto_igual"
  | "link"
  | "fora_de_hora"
  | "diario_para_muitos"
  | "mesmo_minuto"
  | "arquivo_para_muitos"
  | "dia_cheio"
  | "dia_lotado";

export interface AlertaDeRisco {
  motivo: MotivoDeRisco;
  nivel: Exclude<NivelDeRisco, "baixo">;
}

export interface EntradaDoRisco {
  /** Quantas pessoas recebem. */
  destinatarios: number;
  texto: string;
  temMidia: boolean;
  /** `nenhuma`, `diaria`, `semanal`… (a régua de `mensagens_agendadas`). */
  recorrencia: string;
  intervaloDias: number | null;
  /** Hora de parede `HH:mm`, ou `null` quando ainda não foi escolhida. */
  hora: string | null;
  /** Minutos de variação sorteados a cada envio. */
  variacaoMin: number;
  /** Outras mensagens já agendadas para o mesmo dia nesta empresa. */
  jaNoDia: number;
}

/** A partir daqui, o aviso para muita gente pede atenção; acima do teto, é risco alto. */
export const PESSOAS_ATENCAO = 10;
export const PESSOAS_TETO = 20;
/** Mensagens no mesmo dia (as já agendadas mais as deste aviso). */
export const DIA_ATENCAO = 30;
export const DIA_TETO = 60;
/** Janela de horário em que mensagem de trabalho é esperada. */
export const HORA_INICIO = 8;
export const HORA_FIM = 21;

const LINK = /(https?:\/\/|www\.)\S+/i;

function ehDiario(recorrencia: string, intervaloDias: number | null): boolean {
  return recorrencia === "diaria" || (recorrencia === "a_cada_n_dias" && (intervaloDias ?? 0) <= 1);
}

export function avaliarRisco(e: EntradaDoRisco): { nivel: NivelDeRisco; alertas: AlertaDeRisco[] } {
  const alertas: AlertaDeRisco[] = [];
  const n = Math.max(0, e.destinatarios);

  if (n > PESSOAS_TETO) alertas.push({ motivo: "pessoas_demais", nivel: "alto" });
  else if (n > PESSOAS_ATENCAO) alertas.push({ motivo: "muitas_pessoas", nivel: "medio" });

  const texto = e.texto.trim();
  if (n > 1 && texto.length > 0 && !/\{nome\}/i.test(texto)) alertas.push({ motivo: "texto_igual", nivel: "medio" });
  if (LINK.test(texto)) alertas.push({ motivo: "link", nivel: n > PESSOAS_ATENCAO ? "alto" : "medio" });

  if (e.hora) {
    const h = Number(e.hora.slice(0, 2));
    if (Number.isFinite(h) && (h < HORA_INICIO || h >= HORA_FIM)) alertas.push({ motivo: "fora_de_hora", nivel: "medio" });
  }

  if (ehDiario(e.recorrencia, e.intervaloDias) && n > 5) alertas.push({ motivo: "diario_para_muitos", nivel: "medio" });
  if (e.recorrencia !== "nenhuma" && e.variacaoMin <= 0) alertas.push({ motivo: "mesmo_minuto", nivel: "medio" });
  if (e.temMidia && n > PESSOAS_ATENCAO) alertas.push({ motivo: "arquivo_para_muitos", nivel: "medio" });

  const noDia = Math.max(0, e.jaNoDia) + n;
  if (noDia > DIA_TETO) alertas.push({ motivo: "dia_lotado", nivel: "alto" });
  else if (noDia > DIA_ATENCAO) alertas.push({ motivo: "dia_cheio", nivel: "medio" });

  const nivel: NivelDeRisco = alertas.some((a) => a.nivel === "alto")
    ? "alto"
    : alertas.length > 0
      ? "medio"
      : "baixo";
  return { nivel, alertas };
}
