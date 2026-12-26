/**
 * Em que grupo do follow-up cada conversa cai (docs/specs/followup-de-anuncios.md,
 * seção 1), e para onde foi cada contato no relatório. Regra pura: recebe as
 * datas que a conversa já guarda (`last_inbound_at`, `last_outbound_at`,
 * `snooze_until`) e a situação do contato, e devolve o grupo.
 */
import { SITUACOES_FINAIS, type Situacao } from "./vocabulario";

export const BALDES = ["responder_agora", "enviar_hoje", "retornar_hoje", "retomar"] as const;
export type Balde = (typeof BALDES)[number];

export interface DatasDaConversa {
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  snooze_until: string | null;
}

const HORA_MS = 3_600_000;

function ms(iso: string | null): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/** O cliente falou por último (e a equipe ainda não respondeu). */
export function clienteFalouPorUltimo(c: DatasDaConversa): boolean {
  const entrada = ms(c.last_inbound_at);
  if (entrada === null) return false;
  const saida = ms(c.last_outbound_at);
  return saida === null || entrada > saida;
}

/**
 * O grupo do follow-up, ou `null` quando a conversa não precisa de ação agora
 * (a equipe acabou de responder e o cliente ainda tem tempo). O grupo
 * `enviar_hoje` não sai daqui: é o da sequência preparada (`carregar.ts`).
 *
 * `inicioDoDia`/`fimDoDia` são o dia de hoje no fuso da empresa.
 */
export function baldeDaConversa(
  c: DatasDaConversa,
  opcoes: { agora: Date; horasParaRetomar: number; inicioDoDia: Date; fimDoDia: Date },
): Balde | null {
  const adiada = ms(c.snooze_until);
  if (adiada !== null && adiada >= opcoes.inicioDoDia.getTime() && adiada <= opcoes.fimDoDia.getTime()) {
    return "retornar_hoje";
  }
  if (clienteFalouPorUltimo(c)) return "responder_agora";
  const saida = ms(c.last_outbound_at);
  if (saida === null) return null;
  if (opcoes.agora.getTime() - saida >= opcoes.horasParaRetomar * HORA_MS) return "retomar";
  return null;
}

/** As situações do relatório "Para onde vão os contatos" (a situação gravada mais as duas lidas da conversa). */
export const DESTINOS = [
  "sem_retorno",
  "em_andamento",
  "orcamento_enviado",
  "agendou",
  "fechou",
  "so_informacao",
  "conversa_abandonada",
  "nao_fechou",
] as const;
export type Destino = (typeof DESTINOS)[number];

export const ROTULO_DO_DESTINO: Record<Destino, string> = {
  sem_retorno: "Sem retorno",
  em_andamento: "Em andamento",
  orcamento_enviado: "Orçamento enviado",
  agendou: "Agendou",
  fechou: "Fechou",
  so_informacao: "Só pediu informação",
  conversa_abandonada: "Conversa abandonada",
  nao_fechou: "Não fechou",
};

/**
 * Para onde o contato foi. A situação final gravada vence; sem ela, a conversa
 * decide: o cliente parou de responder há mais de `horasParaRetomar` (sem
 * retorno), a equipe deixou o cliente esperando mais de 24 horas (conversa
 * abandonada), ou segue em andamento (ou com orçamento enviado).
 */
export function destinoDoContato(
  situacao: Situacao | null,
  c: DatasDaConversa,
  opcoes: { agora: Date; horasParaRetomar: number },
): Destino {
  if (situacao && SITUACOES_FINAIS.has(situacao)) return situacao as Destino;
  const agora = opcoes.agora.getTime();
  if (clienteFalouPorUltimo(c)) {
    const entrada = ms(c.last_inbound_at)!;
    if (agora - entrada > 24 * HORA_MS) return "conversa_abandonada";
  } else {
    const saida = ms(c.last_outbound_at);
    if (saida !== null && agora - saida >= opcoes.horasParaRetomar * HORA_MS) return "sem_retorno";
  }
  return situacao === "orcamento_enviado" ? "orcamento_enviado" : "em_andamento";
}
