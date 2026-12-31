/**
 * OS ANEXOS DE UMA MENSAGEM AGENDADA. O primeiro mora nas colunas `midia_*` (de
 * quando só cabia um); os demais, em `anexos_extras`. Só aqui se sabe disso:
 * quem lê e quem grava passa por estas duas funções.
 */
export const MAX_ANEXOS = 10;

export interface AnexoAgendado {
  path: string;
  tipo: "image" | "video" | "audio" | "document";
  mime: string;
  nome?: string | null;
  tamanho: number;
}

export interface LinhaComAnexos {
  midia_path?: string | null;
  midia_tipo?: AnexoAgendado["tipo"] | null;
  midia_mime?: string | null;
  midia_nome?: string | null;
  midia_tamanho?: number | null;
  anexos_extras?: AnexoAgendado[] | null;
}

export function anexosDaLinha(l: LinhaComAnexos): AnexoAgendado[] {
  if (!l.midia_path || !l.midia_tipo) return [];
  return [
    {
      path: l.midia_path,
      tipo: l.midia_tipo,
      mime: l.midia_mime ?? "application/octet-stream",
      nome: l.midia_nome ?? null,
      tamanho: l.midia_tamanho ?? 1,
    },
    ...(Array.isArray(l.anexos_extras) ? l.anexos_extras : []),
  ];
}

export function colunasDosAnexos(anexos: readonly AnexoAgendado[]) {
  const [primeiro, ...extras] = anexos;
  return {
    midia_path: primeiro?.path ?? null,
    midia_tipo: primeiro?.tipo ?? null,
    midia_mime: primeiro?.mime ?? null,
    midia_nome: primeiro?.nome ?? null,
    midia_tamanho: primeiro?.tamanho ?? null,
    anexos_extras: extras.map(({ path, tipo, mime, nome, tamanho }) => ({ path, tipo, mime, nome: nome ?? null, tamanho })),
  };
}

/** Áudio sai como voz, sem legenda: o texto vai no primeiro dos outros. `-1` = nenhum leva. */
export function indiceComLegenda(anexos: ReadonlyArray<{ tipo: AnexoAgendado["tipo"] }>): number {
  return anexos.findIndex((a) => a.tipo !== "audio");
}
