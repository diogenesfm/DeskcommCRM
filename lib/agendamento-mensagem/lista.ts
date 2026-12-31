/**
 * LISTA DOS AGENDAMENTOS DE TODAS AS CONVERSAS QUE A SESSÃO ENXERGA (segunda
 * parte da #3118, escopo do "Exibir todos").
 *
 * A RÉGUA É A DA CONVERSA, não a do autor. Quem lê é o cliente de SESSÃO: a
 * policy de `mensagens_agendadas` (migration 20261111132432_9336) confere a
 * linha em `conversations` pela RLS dela, então o PostgREST só devolve o
 * agendamento cuja conversa a pessoa enxerga — papel, `visibility_mode`, setor,
 * participante e contato pessoal valem aqui sem uma linha de cópia. O gestor vê
 * o envio que OUTRO atendente agendou numa conversa da equipe; quem não enxerga
 * a conversa não vê o envio dela. Por isso esta consulta NÃO filtra por
 * `created_by_user_id`: fazer isso esconderia justamente o envio do colega.
 *
 * Quem chama passa o cliente de sessão, nunca o `service_role`: o admin ignora a
 * RLS e devolveria a empresa inteira.
 */
import type { AnexoAgendado } from "@/lib/agendamento-mensagem/anexos";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

/** Teto explícito da página: o PostgREST corta em 1000, e a tela não pede mais que isso. */
export const LIMITE_PADRAO = 20;
export const LIMITE_MAXIMO = 50;

/**
 * O contato vem junto porque a lista cruza conversas: sem o nome, duas linhas
 * para "11:00" não dizem de quem são. O embed segue a FK `contact_id`.
 */
export const COLUNAS_DA_LISTA =
  "id, conversation_id, contact_id, title, body, scheduled_at, status, se_desconectado, motivo, created_at, recorrencia, intervalo_dias, inicio_local, termino_local, tz, midia_path, midia_tipo, midia_mime, midia_nome, midia_tamanho, anexos_extras, nova_tentativa_em, channel_session_id, created_by_user_id, mensagem:messages(status), contato:contacts(name, display_name, address_book_name, phone_number)";

export interface AgendamentoDaLista {
  id: string;
  conversation_id: string;
  contact_id: string;
  title: string | null;
  body: string;
  scheduled_at: string;
  status: "agendada" | "encaminhada" | "falhou" | "cancelada";
  se_desconectado: "esperar" | "cancelar";
  motivo: string | null;
  created_at: string;
  recorrencia?: "nenhuma" | "diaria" | "semanal" | "quinzenal" | "mensal" | "trimestral" | "semestral" | "anual" | "a_cada_n_dias";
  intervalo_dias?: number | null;
  inicio_local?: string | null;
  termino_local?: string | null;
  tz?: string | null;
  midia_path?: string | null;
  midia_tipo?: "image" | "video" | "audio" | "document" | null;
  midia_mime?: string | null;
  midia_nome?: string | null;
  midia_tamanho?: number | null;
  anexos_extras?: AnexoAgendado[] | null;
  /** Falhou e o CRM vai tentar de novo nesta hora. */
  nova_tentativa_em?: string | null;
  channel_session_id?: string | null;
  created_by_user_id?: string | null;
  mensagem: { status: string } | null;
  contato: { name: string | null; display_name?: string | null; address_book_name?: string | null; phone_number: string | null } | null;
}

/** `enviada` e `falhou` olham o status da MENSAGEM, como `desfechoDoAgendamento`. */
export const SITUACOES = ["agendada", "enviada", "falhou", "cancelada", "todas"] as const;
export type SituacaoDaLista = (typeof SITUACOES)[number];

export interface FiltrosDaLista {
  situacao?: SituacaoDaLista;
  /** Instantes ISO: `de` entra, `ate` não (é o primeiro instante fora do período). */
  de?: string;
  ate?: string;
  canal?: string;
  atendente?: string;
}

const filtrosSchema = z.object({
  situacao: z.enum(SITUACOES).optional(),
  de: z.iso.datetime({ offset: true }).optional(),
  ate: z.iso.datetime({ offset: true }).optional(),
  canal: z.uuid().optional(),
  atendente: z.uuid().optional(),
});

type Parametros = { get: (nome: string) => string | null };

/** Só dígitos: `-7`, `1e3` e lixo não viram número por acidente. */
function inteiroPositivo(bruto: string | null): number | null {
  if (bruto === null) return null;
  const limpo = bruto.trim();
  if (!/^\d+$/.test(limpo)) return null;
  return Number(limpo);
}

/**
 * `limit`/`offset` da query string, com os limites aplicados no servidor: o teto
 * não depende de a tela pedir direito. Valor ausente ou inválido cai no padrão;
 * `limit=0` também (página vazia não é página).
 */
export function paginaDaConsulta(parametros: Parametros): { limite: number; deslocamento: number } {
  const limite = inteiroPositivo(parametros.get("limit"));
  const deslocamento = inteiroPositivo(parametros.get("offset"));
  return {
    limite: limite !== null && limite > 0 ? Math.min(limite, LIMITE_MAXIMO) : LIMITE_PADRAO,
    deslocamento: deslocamento ?? 0,
  };
}

/**
 * Os filtros da tela "Mensagens agendadas". Valor inválido é RECUSADO: ignorar
 * devolveria uma lista que não é a pedida, com cara de resposta certa.
 */
export function filtrosDaConsulta(parametros: Parametros): { ok: true; filtros: FiltrosDaLista } | { ok: false } {
  const bruto: Record<string, string> = {};
  for (const nome of ["situacao", "de", "ate", "canal", "atendente"]) {
    const valor = parametros.get(nome);
    if (valor) bruto[nome] = valor;
  }
  const lido = filtrosSchema.safeParse(bruto);
  return lido.success ? { ok: true, filtros: lido.data } : { ok: false };
}

/** Tem mais linha depois desta página? `total` nulo (sem contagem) cai na página cheia. */
export function temMaisPagina(deslocamento: number, nestaPagina: number, total: number | null, limite: number): boolean {
  if (total === null) return nestaPagina >= limite;
  return deslocamento + nestaPagina < total;
}

export async function listarAgendamentosVisiveis(
  sessao: SupabaseClient,
  opcoes: { organizationId: string; limite: number; deslocamento: number; filtros?: FiltrosDaLista },
): Promise<{ linhas: AgendamentoDaLista[]; total: number | null; erro: string | null }> {
  // `.order("scheduled_at")` DESCENDENTE, como na lista da conversa: o mais
  // recente/futuro primeiro. A lista mistura todos os status, e em ordem
  // ascendente o histórico já resolvido enchia a página 1 e empurrava os envios
  // pendentes para a última. O `id` desempata — sem ele, duas linhas no mesmo
  // minuto podem trocar de lugar entre a página 1 e a 2 e uma delas some.
  // Só as pendentes invertem: ali, a pergunta é "qual sai primeiro?".
  const f = opcoes.filtros ?? {};
  const ascending = f.situacao === "agendada";
  let consulta = sessao
    .from("mensagens_agendadas")
    .select(COLUNAS_DA_LISTA, { count: "exact" })
    .eq("organization_id", opcoes.organizationId);

  if (f.situacao === "agendada" || f.situacao === "cancelada") consulta = consulta.eq("status", f.situacao);
  // O filtro no embed zera a `mensagem` que não casa; o `is null` decide a linha.
  if (f.situacao === "enviada") {
    consulta = consulta.eq("status", "encaminhada").neq("mensagem.status", "failed").not("mensagem", "is", null);
  }
  if (f.situacao === "falhou") {
    consulta = consulta.eq("mensagem.status", "failed").or("status.eq.falhou,mensagem.not.is.null");
  }
  if (f.de) consulta = consulta.gte("scheduled_at", f.de);
  if (f.ate) consulta = consulta.lt("scheduled_at", f.ate);
  if (f.canal) consulta = consulta.eq("channel_session_id", f.canal);
  if (f.atendente) consulta = consulta.eq("created_by_user_id", f.atendente);

  const { data, error, count } = await consulta
    .order("scheduled_at", { ascending })
    .order("id", { ascending })
    .range(opcoes.deslocamento, opcoes.deslocamento + opcoes.limite - 1);
  if (error) return { linhas: [], total: null, erro: error.message };
  return { linhas: (data ?? []) as unknown as AgendamentoDaLista[], total: count ?? null, erro: null };
}
