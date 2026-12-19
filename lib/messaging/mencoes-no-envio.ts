import { embutirMencoes, type MencaoEscolhida } from "@/lib/notifications/mentions";
import type { RemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";

/**
 * Marcar gente no GRUPO do WhatsApp (`@` em modo resposta).
 *
 * O campo mostra `@Nome`; o WhatsApp quer `@<identificador>` no texto e a lista
 * de marcados à parte. O id da escolha leva o prefixo `wa:` para não se
 * confundir com a menção de atendente da nota interna (o id dela é um uuid).
 */
const PREFIXO = "wa:";
const TOKEN = /@\[([^\]\n]{1,120})\]\(mencao:wa:(\d{5,40})@(lid|c\.us)\)/g;

export const idDaMencaoDeGrupo = (jid: string) => `${PREFIXO}${jid}`;
export const ehMencaoDeGrupo = (m: MencaoEscolhida) => m.id.startsWith(PREFIXO);

/** `@Nome` → `@<identificador>` + a lista no formato de `metadata.mentions`. */
export function corpoComMencoesDeGrupo(
  texto: string,
  escolhidas: readonly MencaoEscolhida[],
): { body: string; mentions: RemetenteDeGrupo[] } {
  const mentions = new Map<string, RemetenteDeGrupo>();
  const body = embutirMencoes(texto, escolhidas.filter(ehMencaoDeGrupo)).replace(
    TOKEN,
    (_token, name: string, digitos: string, tipo: string) => {
      mentions.set(digitos, {
        name,
        lid: tipo === "lid" ? digitos : null,
        phone: tipo === "lid" ? null : `+${digitos}`,
      });
      return `@${digitos}`;
    },
  );
  return { body, mentions: [...mentions.values()] };
}

/** Os endereços que o canal marca: só quem está na lista E no texto. */
export function enderecosMencionados(body: string | null | undefined, mentions: readonly RemetenteDeGrupo[]): string[] {
  const noTexto = new Set([...(body ?? "").matchAll(/@(\d{5,40})/g)].map((m) => m[1]));
  return mentions.flatMap((m) => {
    const digitos = m.lid ?? m.phone?.slice(1);
    return digitos && noTexto.has(digitos) ? [`${digitos}@${m.lid ? "lid" : "c.us"}`] : [];
  });
}
