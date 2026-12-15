/**
 * O que vale só para uma pessoa numa conversa (migration 9632,
 * docs/specs/menu-do-botao-direito.md): silenciar notificações e favorita.
 */

export const DURACOES_DO_SILENCIO = ["8h", "1semana", "sempre"] as const;
export type DuracaoDoSilencio = (typeof DURACOES_DO_SILENCIO)[number];

/** `infinity` no Postgres: "Sempre". O PostgREST devolve a mesma palavra. */
export const SILENCIO_SEMPRE = "infinity";

const HORA = 60 * 60 * 1000;

/** O valor de `silenciada_ate` para a escolha do menu; `null` reativa. */
export function silenciadaAte(duracao: DuracaoDoSilencio | null, agora: Date = new Date()): string | null {
  if (duracao === null) return null;
  if (duracao === "sempre") return SILENCIO_SEMPRE;
  const ms = duracao === "8h" ? 8 * HORA : 7 * 24 * HORA;
  return new Date(agora.getTime() + ms).toISOString();
}

/** A conversa está silenciada para esta pessoa agora? */
export function estaSilenciada(silenciadaAteValor: string | null | undefined, agora: Date = new Date()): boolean {
  if (!silenciadaAteValor) return false;
  if (silenciadaAteValor === SILENCIO_SEMPRE) return true;
  const fim = Date.parse(silenciadaAteValor);
  return Number.isFinite(fim) && fim > agora.getTime();
}
