"use client";
/**
 * As cores das categorias de contato da empresa (docs/specs/categorias-de-contato.md).
 * Lidas uma vez por sessão de tela: mudam só quando o administrador grava.
 * Sem resposta, as cores padrão — a etiqueta nunca fica sem cor.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { CORES_PADRAO, type CategoriaMarcada } from "@/lib/contacts/categorias";

export type CoresDasCategorias = Record<CategoriaMarcada, string>;

const CHAVE = ["cores-das-categorias"] as const;

export function useCoresDasCategorias(): CoresDasCategorias {
  const { data } = useQuery({
    queryKey: CHAVE,
    staleTime: 5 * 60_000,
    queryFn: async () =>
      (await apiClient.get<{ data: CoresDasCategorias }>("/api/v1/settings/cores-das-categorias")).data,
  });
  return data ?? CORES_PADRAO;
}

export function useGravarCoresDasCategorias() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cores: CoresDasCategorias) => apiClient.patch("/api/v1/settings/cores-das-categorias", cores),
    onSettled: () => qc.invalidateQueries({ queryKey: CHAVE }),
  });
}
