"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { apiClient } from "@/lib/api/client";
import { HEADER_ORG_DA_ABA } from "@/lib/auth/org-da-aba";
import { valeBuscarMensagens, type ResultadoDaBusca } from "@/lib/inbox/busca-em-mensagens";

const ESPERA_MS = 300;

/** Mensagens de qualquer data com o termo; em uma conversa, ou em todas quando `conversaId` falta. */
export function useBuscaEmMensagens(termo: string, conversaId?: string) {
  const orgId = useAuth().activeOrg?.orgId;
  // Quem digita não dispara uma consulta por letra.
  const [parado, setParado] = useState(termo);
  useEffect(() => {
    const espera = setTimeout(() => setParado(termo), ESPERA_MS);
    return () => clearTimeout(espera);
  }, [termo]);

  const vale = valeBuscarMensagens(termo);
  const consulta = useQuery({
    queryKey: ["busca-em-mensagens", orgId, conversaId ?? null, parado.trim()],
    enabled: vale && valeBuscarMensagens(parado),
    staleTime: 30_000,
    queryFn: ({ signal }) => {
      const qs = new URLSearchParams({ q: parado.trim() });
      if (conversaId) qs.set("conversation_id", conversaId);
      return apiClient.get<{ data: ResultadoDaBusca }>(`/api/v1/messages/busca?${qs}`, {
        signal,
        headers: orgId ? { [HEADER_ORG_DA_ABA]: orgId } : undefined,
      });
    },
  });
  const atual = vale && parado === termo;
  return {
    vale,
    resultado: atual ? consulta.data?.data : undefined,
    procurando: vale && (!atual || consulta.isPending),
    falhou: atual && consulta.isError,
    tentarDeNovo: consulta.refetch,
  };
}
