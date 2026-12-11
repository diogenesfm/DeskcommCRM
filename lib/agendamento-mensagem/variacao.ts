/**
 * Variação de horário de uma mensagem agendada (`mensagens_agendadas.variacao_min`,
 * migration 9626).
 *
 * Um aviso que sai toda segunda exatamente às 09:00:00 tem cara de robô. Com a
 * variação ligada, cada envio sai num minuto sorteado entre o horário marcado e
 * `variacao_min` minutos depois. O sorteio vale para cada ocorrência: a régua da
 * série (`inicio_local`) continua limpa, e a próxima ocorrência é calculada a
 * partir dela, então a variação nunca se acumula semana após semana.
 *
 * Só ATRASA, nunca adianta: adiantar poderia mandar antes do horário escolhido
 * ou antes de "agora" na primeira ocorrência.
 */
export const VARIACAO_MAX_MIN = 60;

/** `iso` + um número inteiro de minutos sorteado entre 0 e `variacaoMin`. */
export function comVariacao(iso: string, variacaoMin: number | null | undefined, sortear: () => number = Math.random): string {
  const v = Math.min(VARIACAO_MAX_MIN, Math.max(0, Math.floor(variacaoMin ?? 0)));
  if (v === 0) return iso;
  const minutos = Math.min(v, Math.floor(sortear() * (v + 1)));
  return new Date(new Date(iso).getTime() + minutos * 60_000).toISOString();
}
