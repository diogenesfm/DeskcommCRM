/**
 * Chamadas da tela de follow-up. Uma função por rota, com o erro da API virando
 * `Error` com a mensagem que a rota escreveu (já em português).
 */
import type { Destino } from "@/lib/followup-de-anuncios/baldes";
import type { CartaoDoQuadro, LinhaDoRelatorio, ListaDoFollowup } from "@/lib/followup-de-anuncios/carregar";
import type { ConfigDoFollowup } from "@/lib/followup-de-anuncios/config";
import type { Criterio } from "@/lib/followup-de-anuncios/criterios";
import type { Canal, FiltroDeCanal, Situacao, TipoDeAchado } from "@/lib/followup-de-anuncios/vocabulario";

async function chamar<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { message?: string } } | null;
  if (!res.ok || !json || json.data === undefined) {
    throw new Error(json?.error?.message ?? "Não foi possível concluir agora.");
  }
  return json.data;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

export interface Periodo {
  de?: string;
  ate?: string;
}

function qs(p: Record<string, string | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) u.set(k, v);
  return u.toString();
}

export type ListaDaApi = ListaDoFollowup;

export interface RelatorioDaApi {
  resumo: { contatos: number; vendas: number; receita_cents: number };
  linhas: LinhaDoRelatorio[];
  por_canal: Record<Canal, { contatos: number; vendas: number; receita_cents: number }>;
  destinos: Record<Destino, number>;
}

export interface AuditoriaDaApi {
  semana: string | null;
  semanas: string[];
  auditorias: {
    id: string;
    conversation_id: string;
    contact_id: string | null;
    nome: string;
    canal: Canal;
    atendente: string | null;
    atendente_user_id: string | null;
    nota: number;
    nota_final: number;
    nota_revisada: number | null;
    motivo_da_revisao: string | null;
    revisada_em: string | null;
    autor: "pessoa" | "agente" | "misto" | null;
    playbook_versao: number | null;
    criterios: { criterio: Criterio; nota: number; justificativa?: string; evidencias?: string[] }[];
    primeira_resposta_segundos: number | null;
    achados: { tipo: TipoDeAchado; texto: string }[];
    resumo: string | null;
    proxima_mensagem: string | null;
  }[];
  sugestoes: { id: string; titulo: string; texto: string; status: "nova" | "feita" | "descartada" }[];
}

export type ConfigDaApi = ConfigDoFollowup & { pode_editar: boolean };

/** O corpo do PUT da configuração: o que o admin escolhe, sem o que o servidor guarda sozinho. */
export function corpoDaConfig(c: ConfigDaApi) {
  return {
    dias_para_sair: c.dias_para_sair,
    horas_para_retomar: c.horas_para_retomar,
    texto_de_retomada: c.texto_de_retomada?.trim() || null,
    leitura_automatica: c.leitura_automatica,
    mover_no_funil: c.mover_no_funil,
    auditoria_ativa: c.auditoria_ativa,
    auditoria_dia: c.auditoria_dia,
    auditoria_origens: c.auditoria_origens,
    sequencia_horas: c.sequencia_horas,
    sequencia_textos: c.sequencia_horas.map((_, i) => c.sequencia_textos[i]?.trim() ?? ""),
    sequencia_com_ia: c.sequencia_com_ia,
    preparar_sozinho: c.preparar_sozinho,
  };
}

export interface PlaybookDaApi {
  ativo: { versao: number; conteudo: string } | null;
  versoes: { versao: number; conteudo: string; criado_por: string | null; created_at: string }[];
  modelo: string;
  limite: number;
}

const BASE = "/api/v1/followup-de-anuncios";

export const api = {
  lista: (canal: FiltroDeCanal, responsavel?: string) => chamar<ListaDaApi>(`${BASE}?${qs({ canal, responsavel })}`),
  prepararFollowup: (conversationId: string) =>
    chamar<{ id: string }>(`${BASE}/sequencias`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ conversation_id: conversationId }),
    }),
  cancelarFollowup: (id: string) => chamar<{ cancelada: boolean }>(`${BASE}/sequencias/${id}`, { method: "DELETE" }),
  enviarFollowup: (id: string, texto: string) =>
    chamar<{ faltam: number }>(`${BASE}/sequencias/mensagens/${id}`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ acao: "enviar", texto }),
    }),
  pularFollowup: (id: string) =>
    chamar<{ faltam: number }>(`${BASE}/sequencias/mensagens/${id}`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ acao: "pular" }),
    }),
  quadro: (canal: FiltroDeCanal, p: Periodo) =>
    chamar<{ colunas: Record<Situacao, CartaoDoQuadro[]>; orcamento_em_aberto_cents: number }>(
      `${BASE}/quadro?${qs({ canal, de: p.de, ate: p.ate })}`,
    ),
  relatorio: (canal: FiltroDeCanal, p: Periodo, agrupar: "dia" | "semana" | "mes") =>
    chamar<RelatorioDaApi>(`${BASE}/relatorio?${qs({ canal, de: p.de, ate: p.ate, agrupar })}`),
  marcar: (contactId: string, corpo: { situacao: Situacao; valor_cents?: number | null; motivo_da_perda?: string | null }) =>
    chamar<{ salvo: boolean; funil: string | null }>(`${BASE}/situacoes/${contactId}`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify(corpo),
    }),
  config: () => chamar<ConfigDaApi>(`${BASE}/config`),
  salvarConfig: (corpo: Record<string, unknown>) =>
    chamar<{ salvo: boolean }>(`${BASE}/config`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(corpo) }),
  auditoria: (semana?: string) => chamar<AuditoriaDaApi>(`${BASE}/auditoria?${qs({ semana })}`),
  auditarAgora: () =>
    chamar<{ semana: string; auditadas: number; falhas: number; sugestoes: number }>(`${BASE}/auditoria`, { method: "POST" }),
  revisarNota: (id: string, corpo: { nota: number; motivo: string } | { nota: null }) =>
    chamar<{ id: string }>(`${BASE}/auditoria/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(corpo) }),
  playbook: () => chamar<PlaybookDaApi>(`${BASE}/playbook`),
  salvarPlaybook: (conteudo: string) =>
    chamar<{ versao: number; sem_mudanca: boolean }>(`${BASE}/playbook`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ conteudo }),
    }),
  sugestao: (id: string, status: "nova" | "feita" | "descartada") =>
    chamar<{ id: string }>(`${BASE}/sugestoes/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ status }) }),
};

/** "R$ 1.800,00" a partir de centavos. */
export function reais(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "-";
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** "02/12, 10:47" no fuso do navegador, no idioma da interface (`useTagDeIdioma`). */
export function dataHora(iso: string | null | undefined, idioma: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  const dia = d.toLocaleDateString(idioma, { day: "2-digit", month: "2-digit" });
  const hora = d.toLocaleTimeString(idioma, { hour: "2-digit", minute: "2-digit" });
  return `${dia}, ${hora}`;
}

/** "há 3 dias", "desde ontem", "há 5 horas". */
export function haQuanto(iso: string | null | undefined, agora = Date.now()): string {
  if (!iso) return "";
  const horas = Math.floor((agora - Date.parse(iso)) / 3_600_000);
  if (horas < 1) return "há menos de uma hora";
  if (horas < 24) return horas === 1 ? "há 1 hora" : `há ${horas} horas`;
  const dias = Math.floor(horas / 24);
  return dias === 1 ? "desde ontem" : `há ${dias} dias`;
}
