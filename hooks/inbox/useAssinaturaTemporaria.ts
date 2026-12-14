"use client";
/** "Assinar como…" numa conversa: estado e ações. Ver a rota `assinatura-temporaria`. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

export interface EstadoDaAssinaturaTemporaria {
  disponivel: boolean;
  assinatura_ligada: boolean;
  nome_alternativo: string | null;
  /** Os nomes que ESTA pessoa pode usar (vazio quando não pode trocar). */
  nomes_alternativos?: string[];
  /** Minutos que cada troca vale. */
  duracao_min?: number;
  ativa: { id: string; nome: string; inicio: string; expira_em: string } | null;
}

const chave = (conversationId: string) => ["assinatura-temporaria", conversationId] as const;

export function useAssinaturaTemporaria(conversationId: string | null) {
  const qc = useQueryClient();
  const estado = useQuery({
    queryKey: chave(conversationId ?? "-"),
    enabled: Boolean(conversationId),
    staleTime: 60_000,
    // A troca vence sozinha: relê a cada minuto para o selo sumir na hora certa.
    refetchInterval: 60_000,
    queryFn: async () =>
      (await apiClient.get<{ data: EstadoDaAssinaturaTemporaria }>(
        `/api/v1/conversations/${conversationId}/assinatura-temporaria`,
      )).data,
  });
  const atualizar = () => qc.invalidateQueries({ queryKey: chave(conversationId ?? "-") });
  const ligar = useMutation({
    mutationFn: (nome?: string) =>
      apiClient.post(`/api/v1/conversations/${conversationId}/assinatura-temporaria`, nome ? { nome } : {}),
    onSettled: atualizar,
  });
  const desligar = useMutation({
    mutationFn: () => apiClient.delete(`/api/v1/conversations/${conversationId}/assinatura-temporaria`),
    onSettled: atualizar,
  });
  return { estado, ligar, desligar };
}
