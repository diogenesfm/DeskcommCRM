"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import type { RegistroDeSaldo, SaldoDoProvedor } from "@/lib/ai/saldo/calculo";
import { apiClient } from "@/lib/api/client";

const CHAVE = ["ai", "saldo"] as const;

/** `orgId` separa o cache de quem fica montado enquanto a pessoa troca de empresa (a faixa). */
export function useSaldoDosProvedores(
  opcoes: { orgId?: string; enabled?: boolean; refetchInterval?: number } = {},
) {
  return useQuery({
    queryKey: opcoes.orgId ? [...CHAVE, opcoes.orgId] : CHAVE,
    enabled: opcoes.enabled ?? true,
    refetchInterval: opcoes.refetchInterval ?? false,
    queryFn: async () => (await apiClient.get<{ data: SaldoDoProvedor[] }>("/api/v1/ai/saldo")).data,
    staleTime: 30_000,
  });
}

export function useRegistrarSaldo() {
  const qc = useQueryClient();
  const t = useT();
  return useMutation({
    mutationFn: (registro: RegistroDeSaldo) => apiClient.post("/api/v1/ai/saldo", registro),
    onError: (err) => showApiError(err),
    onSuccess: async (_r, registro) => {
      await qc.invalidateQueries({ queryKey: CHAVE });
      toast.success(registro.tipo === "saldo" ? t("Saldo atualizado") : t("Recarga registrada"));
    },
  });
}
