"use client";
import { useQuery } from "@tanstack/react-query";

import { queryDosFiltrosDeUso, type AiUsageFilters } from "@/hooks/ai/useAiUsage";
import { apiClient } from "@/lib/api/client";
import type { GastoDoAtendente } from "@/lib/followup-de-anuncios/gasto-por-atendente";

export type GastoDaAuditoria = GastoDoAtendente & { nome: string | null };

/** Só o período vale aqui: a auditoria não tem agente nem outro tipo de uso. */
export function useGastoDaAuditoria({ from, to }: Pick<AiUsageFilters, "from" | "to">) {
  return useQuery({
    queryKey: ["ai", "usage", "auditoria-por-atendente", from, to],
    queryFn: async () =>
      (
        await apiClient.get<{ data: GastoDaAuditoria[] }>(
          `/api/v1/ai/usage/auditoria-por-atendente${queryDosFiltrosDeUso({ from, to })}`,
        )
      ).data,
    staleTime: 60_000,
  });
}
