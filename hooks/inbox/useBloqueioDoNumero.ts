"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

/** Bloqueia ou desbloqueia, só no CRM, o número do contato desta conversa. */
export function useBloqueioDoNumero(conversaId: string) {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (bloqueado: boolean) =>
      apiClient.post(`/api/v1/conversations/${conversaId}/bloqueio`, { bloqueado }),
    onSuccess: (_r, bloqueado) => {
      toast.success(bloqueado ? t("Número bloqueado. A conversa foi para a aba Spam.") : t("Número desbloqueado."));
    },
    onError: showApiError,
    onSettled: () => {
      for (const chave of ["conversations", "conversation", "conversation-counts", "contact", "contacts"]) {
        void qc.invalidateQueries({ queryKey: [chave] });
      }
    },
  });
}
