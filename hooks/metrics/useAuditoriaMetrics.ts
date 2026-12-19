"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { NotaDoAtendente } from "@/lib/followup-de-anuncios/desempenho";
import { parametrosDaJanela, type JanelaIso } from "@/lib/metrics/periodo-do-desempenho";

/** O corpo de `GET /api/v1/metrics/auditoria`. */
export interface AuditoriaMetrics {
  semanas: { desde: string; ate: string };
  owner_user_id: string | null;
  atendentes: Array<NotaDoAtendente & { nome: string | null }>;
}

/** Nota da auditoria por atendente no período da tela Desempenho. `owner` filtra (gerente ou acima). */
export function useAuditoriaMetrics(owner: string | null, janela: JanelaIso | null | undefined) {
  const busca = parametrosDaJanela(janela ?? null);
  if (owner) busca.set("owner_user_id", owner);
  return useQuery({
    queryKey: ["metrics", "auditoria", owner ?? "all", janela ?? null],
    queryFn: async () =>
      apiClient.get<{ data: AuditoriaMetrics }>(`/api/v1/metrics/auditoria${busca.size ? `?${busca}` : ""}`),
    enabled: janela !== undefined,
    staleTime: 30_000,
  });
}
