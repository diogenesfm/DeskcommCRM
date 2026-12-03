/**
 * O vocabulário do follow-up de anúncios (docs/specs/followup-de-anuncios.md).
 * A tela, as rotas, a leitura da conversa e a auditoria leem daqui; os CHECK da
 * migration 9520 repetem as mesmas listas como segunda linha de defesa.
 */

export const SITUACOES = [
  "em_andamento",
  "orcamento_enviado",
  "agendou",
  "fechou",
  "nao_fechou",
  "so_informacao",
] as const;
export type Situacao = (typeof SITUACOES)[number];

export const ROTULO_DA_SITUACAO: Record<Situacao, string> = {
  em_andamento: "Em andamento",
  orcamento_enviado: "Orçamento enviado",
  agendou: "Agendou",
  fechou: "Fechou",
  nao_fechou: "Não fechou",
  so_informacao: "Só pediu informação",
};

/** Situações que tiram o contato da lista de follow-up. */
export const SITUACOES_FINAIS: ReadonlySet<Situacao> = new Set(["agendou", "fechou", "nao_fechou", "so_informacao"]);

/**
 * A ordem em que a LEITURA da conversa pode avançar. Só avança: um orçamento
 * mandado depois do agendamento não desfaz o agendamento. "Não fechou" e "Só
 * pediu informação" não estão aqui porque só uma pessoa os marca.
 */
const ORDEM_DA_LEITURA: Partial<Record<Situacao, number>> = {
  em_andamento: 0,
  orcamento_enviado: 1,
  agendou: 2,
  fechou: 3,
};

/** A leitura pode trocar `atual` por `nova`? */
export function leituraPodeAvancar(atual: Situacao | null, nova: Situacao): boolean {
  if (!atual) return true;
  const a = ORDEM_DA_LEITURA[atual];
  const n = ORDEM_DA_LEITURA[nova];
  if (a === undefined || n === undefined) return false;
  return n > a;
}

export const CANAIS = ["google", "meta", "site", "sem_origem"] as const;
export type Canal = (typeof CANAIS)[number];

export const ROTULO_DO_CANAL: Record<Canal, string> = {
  google: "Google Ads",
  meta: "Meta",
  site: "Site",
  sem_origem: "Sem origem",
};

/** O filtro da tela: um canal, os de anúncio e site juntos, ou todos. */
export const FILTROS_DE_CANAL = ["anuncios", "todos", ...CANAIS] as const;
export type FiltroDeCanal = (typeof FILTROS_DE_CANAL)[number];

export function canalPassaNoFiltro(canal: Canal, filtro: FiltroDeCanal): boolean {
  if (filtro === "todos") return true;
  if (filtro === "anuncios") return canal !== "sem_origem";
  return canal === filtro;
}

/**
 * De onde o contato veio, lido do que o CRM já grava no contato: a plataforma
 * do anúncio (`source_metadata.ad_platform`, estampada pela atribuição) e a
 * origem `site` (o código de rastreio da página). Sem nenhum dos dois, "sem origem".
 */
export function canalDoContato(source: string | null | undefined, sourceMetadata: unknown): Canal {
  const meta =
    sourceMetadata && typeof sourceMetadata === "object" && !Array.isArray(sourceMetadata)
      ? (sourceMetadata as Record<string, unknown>)
      : {};
  const plataforma = typeof meta.ad_platform === "string" ? meta.ad_platform : "";
  if (plataforma === "google_ads") return "google";
  if (plataforma === "meta_ads") return "meta";
  const utm = typeof meta.utm_source === "string" ? meta.utm_source.toLowerCase() : "";
  if (utm === "google" || utm === "googleads" || utm === "google_ads") return "google";
  if (["facebook", "instagram", "fb", "ig", "meta"].includes(utm)) return "meta";
  if (source === "site") return "site";
  return "sem_origem";
}

/** Os achados possíveis da auditoria (o modelo escolhe entre estes). */
export const TIPOS_DE_ACHADO = [
  "demorou_a_responder",
  "nao_ofereceu_horario",
  "nao_informou_valor",
  "nao_retomou",
  "sem_proximo_passo",
  "resposta_generica",
  "erro_de_informacao",
  "ponto_forte",
] as const;
export type TipoDeAchado = (typeof TIPOS_DE_ACHADO)[number];

export const ROTULO_DO_ACHADO: Record<TipoDeAchado, string> = {
  demorou_a_responder: "Demorou a responder",
  nao_ofereceu_horario: "Não ofereceu horário",
  nao_informou_valor: "Não explicou o valor",
  nao_retomou: "Não retomou o contato",
  sem_proximo_passo: "Terminou sem próximo passo",
  resposta_generica: "Resposta genérica",
  erro_de_informacao: "Informação errada",
  ponto_forte: "Ponto forte",
};

export const TEXTO_DE_RETOMADA_PADRAO =
  "Oi, {nome}! Conseguiu ver sua agenda? Ainda temos horários para a sua avaliação esta semana. Quer que eu reserve um para você?";
