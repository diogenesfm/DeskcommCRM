/** `<fromMe>_<grupo>@g.us_<id>[_<participante>]` → `<id>`. Sem esse formato, devolve como veio. */
export function idCurtoDeGrupo(externalId: string): string {
  return /@g\.us_([^_]+)/.exec(externalId)?.[1] ?? externalId;
}
