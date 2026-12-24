/** `2026-12-24` → `24/12`. */
export function diaCurto(dia: string): string {
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
}

/** `2026-12` → `12/2026`. */
export function mesCurto(mes: string): string {
  return `${mes.slice(5, 7)}/${mes.slice(0, 4)}`;
}

/** As cores das séries (paleta validada para daltonismo), claras e escuras. */
export const CORES_DAS_SERIES =
  "[--serie-1:#257de0] [--serie-2:#f47230] [--serie-3:#00b894] dark:[--serie-1:#338ced] dark:[--serie-2:#e76624] dark:[--serie-3:#00a888]";

export const ESTILO_DA_DICA = {
  borderRadius: "8px",
  fontSize: "12px",
  border: "1px solid var(--color-border)",
  background: "var(--color-surface)",
  color: "var(--color-text)",
} as const;
