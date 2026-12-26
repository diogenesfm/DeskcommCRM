"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { HEADER_ORG_DA_ABA } from "@/lib/auth/org-da-aba";
import type { MensagemFavorita } from "@/lib/inbox/mensagens-favoritas";
import type { Message } from "@/lib/types/messaging";

/** As estrelas de quem está olhando nesta conversa, da marcada por último para a primeira. */
export function useMensagensFavoritas(conversaId: string | null) {
  const t = useT();
  const qc = useQueryClient();
  const orgId = useAuth().activeOrg?.orgId;
  const chave = ["mensagens-favoritas", orgId, conversaId];
  const consulta = useQuery({
    queryKey: chave,
    enabled: Boolean(conversaId),
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      apiClient.get<{ data: MensagemFavorita[] }>(`/api/v1/conversations/${conversaId}/mensagens-favoritas`, {
        signal,
        headers: orgId ? { [HEADER_ORG_DA_ABA]: orgId } : undefined,
      }),
  });
  const alternar = useMutation({
    mutationFn: ({ mensagem, favorita }: { mensagem: Message; favorita: boolean }) =>
      apiClient.post(`/api/v1/messages/${mensagem.id}/favorita`, { favorita }),
    // A estrela responde ao clique; se a gravação falhar, a releitura a desfaz.
    onMutate: async ({ mensagem, favorita }) => {
      await qc.cancelQueries({ queryKey: chave });
      qc.setQueryData<{ data: MensagemFavorita[] }>(chave, (atual) => {
        const outras = (atual?.data ?? []).filter((m) => m.id !== mensagem.id);
        if (!favorita) return { data: outras };
        const { id, sent_at, direction, type } = mensagem;
        return { data: [{ id, sent_at, direction, type, body: type === "contact" ? "" : (mensagem.body ?? "") }, ...outras] };
      });
    },
    onError: () => toast.error(t("Não consegui salvar.")),
    onSettled: () => qc.invalidateQueries({ queryKey: chave }),
  });
  return {
    itens: consulta.data?.data ?? [],
    carregando: consulta.isPending,
    falhou: consulta.isError,
    tentarDeNovo: consulta.refetch,
    alternar: alternar.mutate,
  };
}
