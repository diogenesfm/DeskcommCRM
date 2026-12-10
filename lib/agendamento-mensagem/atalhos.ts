/**
 * Atalhos do formulário de agendamento: preenchem os campos `date` e `time`
 * com um clique ("Hoje", "Daqui 1 hora", "Amanhã às 9h"...).
 *
 * Tudo na hora de parede do navegador, a mesma que o formulário já usa: o
 * servidor recebe `inicio_local` e o fuso, e calcula o instante. Por isso as
 * funções devolvem só texto `AAAA-MM-DD` e `HH:mm`, nunca um ISO em UTC.
 */

export type AtalhoDeData = "hoje" | "amanha" | "proxima_segunda" | "proxima_semana";
export type AtalhoDeHora =
  | "em_5_minutos"
  | "em_15_minutos"
  | "em_30_minutos"
  | "em_1_hora"
  | "amanha_as_9"
  | "proximo_dia_util_as_9";

const doisDigitos = (n: number) => String(n).padStart(2, "0");

/** `AAAA-MM-DD` no fuso do navegador. */
export function dataLocal(d: Date): string {
  return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
}

/** `HH:mm` no fuso do navegador. */
export function horaLocal(d: Date): string {
  return `${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}`;
}

/** Soma dias pelo calendário (não por 24h): atravessa a troca de horário sem pular a data. */
function somarDias(base: Date, dias: number): Date {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + dias);
  return d;
}

/**
 * Soma minutos e arredonda para o PRÓXIMO minuto cheio. O campo `time` não tem
 * segundos: sem arredondar para cima, "daqui 5 minutos" às 10:00:50 viraria
 * 10:05, só 4min10s à frente.
 */
function somarMinutosArredondandoParaCima(base: Date, minutos: number): Date {
  const d = new Date(base.getTime() + minutos * 60_000);
  if (d.getSeconds() > 0 || d.getMilliseconds() > 0) {
    d.setSeconds(0, 0);
    d.setMinutes(d.getMinutes() + 1);
  }
  return d;
}

/** Próxima segunda-feira, sempre depois de hoje (numa segunda, é a da semana seguinte). */
function proximaSegunda(agora: Date): Date {
  const dias = ((8 - agora.getDay()) % 7) || 7;
  return somarDias(agora, dias);
}

/** Próximo dia útil (segunda a sexta) depois de hoje. Feriado não entra na conta. */
function proximoDiaUtil(agora: Date): Date {
  let d = somarDias(agora, 1);
  while (d.getDay() === 0 || d.getDay() === 6) d = somarDias(d, 1);
  return d;
}

/** Só a data: a hora escolhida pela pessoa continua como está. "Próxima semana" é daqui a 7 dias. */
export function dataDoAtalho(atalho: AtalhoDeData, agora: Date = new Date()): string {
  switch (atalho) {
    case "hoje":
      return dataLocal(agora);
    case "amanha":
      return dataLocal(somarDias(agora, 1));
    case "proxima_segunda":
      return dataLocal(proximaSegunda(agora));
    case "proxima_semana":
      return dataLocal(somarDias(agora, 7));
  }
}

/**
 * Data E hora: "daqui 1 hora" às 23:30 cai no dia seguinte, então o atalho de
 * hora sempre devolve as duas partes.
 */
export function momentoDoAtalho(atalho: AtalhoDeHora, agora: Date = new Date()): { data: string; hora: string } {
  let d: Date;
  switch (atalho) {
    case "em_5_minutos":
      d = somarMinutosArredondandoParaCima(agora, 5);
      break;
    case "em_15_minutos":
      d = somarMinutosArredondandoParaCima(agora, 15);
      break;
    case "em_30_minutos":
      d = somarMinutosArredondandoParaCima(agora, 30);
      break;
    case "em_1_hora":
      d = somarMinutosArredondandoParaCima(agora, 60);
      break;
    case "amanha_as_9":
      d = somarDias(agora, 1);
      d.setHours(9, 0, 0, 0);
      break;
    case "proximo_dia_util_as_9":
      d = proximoDiaUtil(agora);
      d.setHours(9, 0, 0, 0);
      break;
  }
  return { data: dataLocal(d), hora: horaLocal(d) };
}

/** O que um agendamento NOVO já traz preenchido: hoje, daqui 5 minutos. */
export function momentoPadraoDoFormulario(agora: Date = new Date()): { data: string; hora: string } {
  return momentoDoAtalho("em_5_minutos", agora);
}
