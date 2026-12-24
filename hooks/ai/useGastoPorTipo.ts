"use client";
import { useQuery } from "@tanstack/react-query";

import { queryDosFiltrosDeUso, type AiUsageFilters } from "@/hooks/ai/useAiUsage";
import type { GastoPorTipo } from "@/lib/ai/usage/por-tipo";
import { apiClient } from "@/lib/api/client";

export function useGastoPorTipo(filtros: AiUsageFilters) {
  return useQuery({
    queryKey: ["ai", "usage", "por-tipo", filtros],
    queryFn: async () =>
      (await apiClient.get<{ data: GastoPorTipo[] }>(`/api/v1/ai/usage/por-tipo${queryDosFiltrosDeUso(filtros)}`)).data,
    staleTime: 60_000,
  });
}
