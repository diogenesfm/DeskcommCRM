/**
 * O follow-up com até 6 mensagens (docs/specs/followup-com-sequencia.md): prazos,
 * textos e quem cuida. Regra pura; quem lê e grava é `sequencia-banco.ts`.
 * Nada aqui envia: cada mensagem sai quando uma pessoa clica em Enviar.
 */
import { responsaveisPela, type MembroDosAvisos } from "@/lib/avisos-equipe/pendencias";
import type { RelogioComercial } from "@/lib/horario-comercial/horario";

const HORA_MS = 3_600_000;

export const MOTIVOS_DO_FIM = {
  cliente_respondeu: "O cliente respondeu",
  venda: "Venda feita",
  agendou: "Agendou",
  encerrado: "Atendimento encerrado",
  contato_bloqueado: "Contato bloqueado ou pessoal",
  fluxo_automatico: "Está em um fluxo automático",
  pessoa: "Cancelado pela equipe",
  escrita_recusada: "A IA não escreveu mensagens que pudessem ser usadas",
  contato_anonimizado: "Contato anonimizado",
} as const;

/** O instante, levado para dentro do horário comercial quando a empresa tem um. */
export function dentroDoHorario(instante: number, relogio: RelogioComercial | null): number {
  return relogio ? relogio.noExpediente(instante) : instante;
}

/**
 * Quando cada mensagem vence. Conta da última fala da equipe; se o cliente já
 * está calado há mais que o primeiro prazo, a primeira vence agora e as outras
 * guardam a distância entre si, em vez de vencerem todas juntas.
 */
export function prazos(ultimaDaEquipe: number, horas: number[], agora: number, relogio: RelogioComercial | null): number[] {
  const base = Math.max(ultimaDaEquipe, agora - (horas[0] ?? 0) * HORA_MS);
  return horas.map((h) => dentroDoHorario(base + h * HORA_MS, relogio));
}

/** Os prazos das que faltam depois de um envio: quem envia atrasado não faz a próxima vencer na mesma hora. */
export function prazosDepoisDoEnvio(
  enviada: { apos_horas: number; em: number },
  restantes: { id: string; apos_horas: number; vence_em: number }[],
  relogio: RelogioComercial | null,
): { id: string; vence_em: number }[] {
  return restantes
    .map((m) => ({
      id: m.id,
      antes: m.vence_em,
      vence_em: Math.max(m.vence_em, dentroDoHorario(enviada.em + (m.apos_horas - enviada.apos_horas) * HORA_MS, relogio)),
    }))
    .filter((m) => m.vence_em !== m.antes)
    .map(({ id, vence_em }) => ({ id, vence_em }));
}

/** Troca {nome} pelo primeiro nome; sem nome, tira a marca e a vírgula que sobra. */
export function comNome(texto: string, nome: string | null): string {
  const primeiro = (nome ?? "").trim().split(/\s+/)[0]?.replace(/[^\p{L}\p{M}'’-]/gu, "").slice(0, 24) ?? "";
  return texto
    .replace(/\{nome\}/g, primeiro)
    .replace(/[ \t]+([,!?.])/g, "$1")
    .replace(/,([!?.])/g, "$1")
    .trim();
}

const NUMERO = String.raw`(\d[\d.]*(?:,\d{1,2})?)(\s*mil\b)?`;
const POR_EXTENSO = String.raw`(?:cem|cento|duzentos|trezentos|quatrocentos|quinhentos|seiscentos|setecentos|oitocentos|novecentos|mil|dez|quinze|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|um|dois|três|quatro|cinco|seis|sete|oito|nove)`;

/** Valores, porcentagens e parcelas citados, numa grafia só: "R$ 1.200,00", "1200 reais" e "1,2 mil reais" são o mesmo. */
function valores(texto: string): string[] {
  const achar = (padrao: string, tipo: string) =>
    [...texto.matchAll(new RegExp(padrao, "gi"))].map((m) => {
      const n = Number(m[1]!.replace(/\./g, "").replace(",", ".")) * (m[2] ? 1000 : 1);
      return `${tipo}${Math.round(n * 100)}`;
    });
  return [
    ...achar(String.raw`(?:[$€]|\bBRL)\s*${NUMERO}`, "valor:"),
    ...achar(String.raw`${NUMERO}\s*(?:reais\b|real\b|BRL\b)`, "valor:"),
    ...achar(String.raw`${NUMERO}\s*(?:%|por cento)`, "porcento:"),
    ...achar(String.raw`(?<![\d.,])(\d{1,2})()\s*x(?![\p{L}\d])`, "parcelas:"),
    ...[...texto.matchAll(new RegExp(String.raw`(?<!\p{L}|\d\s*)${POR_EXTENSO}\s+(?:reais|por cento)(?!\p{L})`, "giu"))].map((m) => m[0].toLowerCase().replace(/\s+/g, " ")),
  ];
}

/** Endereços citados, com ou sem `https://` e `www.`: "kobogo.com.br" sozinho também vira link no WhatsApp. */
const enderecos = (texto: string) =>
  [...texto.matchAll(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s)>\]]*)?/gi)].map((m) =>
    m[0]
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .replace(/[.,;!?/]+$/, ""),
  );

/**
 * O que a IA escreveu e não podia: preço, desconto, parcela ou link que não está no playbook nem no
 * que a equipe já mandou nesta conversa. O texto do cliente não conta como fonte.
 */
export function foraDoCombinado(mensagens: string[], fontes: string[]): "preco" | "link" | null {
  const fonte = fontes.join("\n");
  const precos = new Set(valores(fonte));
  const links = new Set(enderecos(fonte));
  if (mensagens.some((m) => valores(m).some((v) => !precos.has(v)))) return "preco";
  if (mensagens.some((m) => enderecos(m).some((l) => !links.has(l)))) return "link";
  return null;
}

export interface Dono {
  /** `u:<usuário do CRM>` ou `m:<pessoa da equipe sem usuário>`. */
  chave: string;
  nome: string;
}

export const SEM_RESPONSAVEL: Dono = { chave: "ninguem", nome: "Sem responsável" };
export const chaveDoUsuario = (userId: string) => `u:${userId}`;

/** A chave da pessoa da equipe: a do usuário do CRM, quando ela tem um. */
export const chaveDoMembro = (m: MembroDosAvisos) => (m.user_id ? chaveDoUsuario(m.user_id) : `m:${m.id}`);

/**
 * Quem cuida da conversa no follow-up: o responsável marcado nela; sem ele, as
 * pessoas da conexão; sem ninguém, os gestores. A mesma ordem dos avisos.
 */
export function donosDaConversa(
  c: { assigned_to_user_id: string | null; assigned_to_user_name: string | null; channel_session_id: string | null },
  equipe: MembroDosAvisos[],
): Dono[] {
  if (c.assigned_to_user_id && !equipe.some((m) => m.user_id === c.assigned_to_user_id)) {
    return [{ chave: chaveDoUsuario(c.assigned_to_user_id), nome: c.assigned_to_user_name || "Atendente" }];
  }
  const donos = responsaveisPela({ responsavel: c.assigned_to_user_id, channel_session_id: c.channel_session_id }, equipe);
  return donos.length ? donos.map((m) => ({ chave: chaveDoMembro(m), nome: m.nome })) : [SEM_RESPONSAVEL];
}
