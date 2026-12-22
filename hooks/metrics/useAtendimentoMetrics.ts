"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { AtendimentoDaPessoa, ResumoDoAtendimento } from "@/lib/horario-comercial/esperas";
import type { HorarioComercial } from "@/lib/horario-comercial/horario";
import { parametrosDaJanela, type JanelaIso } from "@/lib/metrics/periodo-do-desempenho";

/** O corpo de `GET /api/v1/metrics/atendimento`. */
export interface AtendimentoMetrics {
  window: JanelaIso;
  owner_user_id: string | null;
  /** `null` = a empresa ainda não configurou o horário comercial. */
  horario: HorarioComercial | null;
  tempo: (Omit<ResumoDoAtendimento, "atendentes"> & { atendentes: Array<AtendimentoDaPessoa & { nome: string | null }> }) | null;
  conversao: { novos: number; agendaram: number; com_proposta: number; compraram: number };
  tarefas: { com_prazo: number; no_prazo: number; em_atraso: number };
}

/** O atendimento no período da tela Desempenho. `owner` filtra (gerente ou acima). */
export function useAtendimentoMetrics(owner: string | null, janela: JanelaIso | null | undefined) {
  const busca = parametrosDaJanela(janela ?? null);
  if (owner) busca.set("owner_user_id", owner);
  return useQuery({
    queryKey: ["metrics", "atendimento", owner ?? "all", janela ?? null],
    queryFn: async () =>
      apiClient.get<{ data: AtendimentoMetrics }>(`/api/v1/metrics/atendimento${busca.size ? `?${busca}` : ""}`),
    enabled: janela !== undefined,
    staleTime: 30_000,
  });
}

/** Média da pesquisa de satisfação no período. Só gerente ou acima (a rota cobra). */
export function useSatisfacaoDoPeriodo(janela: JanelaIso | null | undefined, ligado: boolean) {
  const busca = new URLSearchParams(janela ? { de: janela.from, ate: janela.to } : {});
  return useQuery({
    queryKey: ["metrics", "satisfacao", janela ?? null],
    queryFn: async () =>
      apiClient.get<{ data: { media: number | null; respostas: number; pedidos: number } }>(
        `/api/v1/metrics/satisfacao${busca.size ? `?${busca}` : ""}`,
      ),
    enabled: ligado && janela !== undefined,
    staleTime: 30_000,
  });
}
