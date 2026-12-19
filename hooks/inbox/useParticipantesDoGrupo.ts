"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";

export interface ParticipanteDoGrupo {
  /** Endereço no WhatsApp (`…@lid` ou `…@c.us`). */
  id: string;
  nome: string;
  telefone: string | null;
}

/** Quem está no grupo, para o `@` do compositor. */
export function useParticipantesDoGrupo(conversationId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["participantes-do-grupo", conversationId],
    queryFn: async () =>
      (await apiClient.get<{ data: ParticipanteDoGrupo[] }>(`/api/v1/conversations/${conversationId}/participantes-do-grupo`)).data,
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}
