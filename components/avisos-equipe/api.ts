/**
 * Chamadas da tela de avisos à equipe. Uma função por rota, com o erro da API
 * virando `Error` com a mensagem que a rota escreveu (já em português).
 */
import type { MembroDaEquipe } from "@/lib/avisos-equipe/equipe";
import type { ResumoDoLote } from "@/lib/avisos-equipe/lista";
import type { MidiaDoAviso } from "@/lib/avisos-equipe/lote";

async function chamar<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { message?: string } } | null;
  if (!res.ok || !json || json.data === undefined) {
    throw new Error(json?.error?.message ?? "Não foi possível concluir agora.");
  }
  return json.data;
}

export interface PessoaDosAvisos {
  id: string;
  nome: string;
  telefone: string;
  user_id: string | null;
  gestor: boolean;
  recebe_pendencias: boolean;
  conexoes: string[];
}

export interface AvisoDePendenciaEnviado {
  id: string;
  tipo: string;
  clientes: number;
  tarefas: number;
  created_at: string;
  nome: string | null;
  situacao: string | null;
}

export interface PainelDePendencias {
  config: {
    ativo: boolean;
    channel_session_id: string | null;
    sem_resposta: boolean;
    abertura: boolean;
    resumo_do_gestor: boolean;
  };
  /** `null` = horário comercial ainda não preenchido. */
  meta_minutos: number | null;
  canais: { id: string; nome: string; conectada: boolean; envia: boolean }[];
  usuarios: { id: string; nome: string | null }[];
  membros: PessoaDosAvisos[];
  envios: AvisoDePendenciaEnviado[];
}

const JSON_HEADERS = { "Content-Type": "application/json" };

export const api = {
  equipe: () => chamar<MembroDaEquipe[]>("/api/v1/equipe-avisos"),
  incluir: (corpo: Record<string, unknown>) =>
    chamar<MembroDaEquipe>("/api/v1/equipe-avisos", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(corpo) }),
  alterar: (id: string, corpo: Record<string, unknown>) =>
    chamar<MembroDaEquipe>(`/api/v1/equipe-avisos/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(corpo) }),
  remover: (id: string) => chamar<{ id: string }>(`/api/v1/equipe-avisos/${id}`, { method: "DELETE" }),
  lotes: () => chamar<ResumoDoLote[]>("/api/v1/avisos-equipe"),
  cancelarLote: (lote: string) =>
    chamar<{ canceladas: number }>(`/api/v1/avisos-equipe/${lote}`, { method: "DELETE" }),
  criarAviso: (corpo: Record<string, unknown>) =>
    chamar<{ lote_id: string; agendados: number; falhas: { membro_id: string; motivo: string }[] }>("/api/v1/avisos-equipe", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(corpo),
    }),
  pendencias: () => chamar<PainelDePendencias>("/api/v1/avisos-de-pendencia"),
  salvarPendencias: (corpo: PainelDePendencias["config"] & { membros: Omit<PessoaDosAvisos, "nome" | "telefone">[] }) =>
    chamar<{ salvo: true }>("/api/v1/avisos-de-pendencia", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(corpo) }),
  volumeDoDia: (data: string, tz: string) =>
    chamar<{ no_dia: number }>(`/api/v1/avisos-equipe/volume?data=${encodeURIComponent(data)}&tz=${encodeURIComponent(tz)}`),
  rascunho: (corpo: { pedido: string; tom: string; membros: string[] }) =>
    chamar<{ texto: string }>("/api/v1/avisos-equipe/rascunho", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(corpo) }),
  subirAnexo: (arquivo: File | Blob, nome: string, notaDeVoz: boolean) => {
    const form = new FormData();
    form.append("file", arquivo, nome);
    if (notaDeVoz) form.append("nota_de_voz", "1");
    return chamar<MidiaDoAviso>("/api/v1/avisos-equipe/midia", { method: "POST", body: form });
  },
};
