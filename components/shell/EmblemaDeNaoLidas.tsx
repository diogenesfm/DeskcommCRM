"use client";
/**
 * Mantém o número de conversas com mensagens não lidas no ícone do app
 * (barra de tarefas). Não desenha nada. A régua é a mesma do filtro
 * "Não lidos" da Inbox: conversas com `unread_count_for_assignee > 0`.
 */
import { useEffect, useState } from "react";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { useConversationCounts } from "@/hooks/inbox/useConversationCounts";
import { aplicarEmblema, emblemaLigado, EVENTO_DO_EMBLEMA } from "@/lib/pwa/emblema-do-app";

export function EmblemaDeNaoLidas() {
  const { activeOrg } = useAuth();
  const [ligado, setLigado] = useState(false);
  const { data } = useConversationCounts(ligado ? (activeOrg?.orgId ?? null) : null, { unread: true });
  const naoLidas = data?.all ?? 0;

  useEffect(() => {
    const ler = () => setLigado(emblemaLigado());
    ler();
    window.addEventListener(EVENTO_DO_EMBLEMA, ler);
    window.addEventListener("storage", ler);
    return () => {
      window.removeEventListener(EVENTO_DO_EMBLEMA, ler);
      window.removeEventListener("storage", ler);
    };
  }, []);

  useEffect(() => {
    aplicarEmblema(naoLidas, ligado);
  }, [naoLidas, ligado]);

  // Sair do CRM (trocar de conta, fechar a aba) não deixa número velho no ícone.
  useEffect(() => () => aplicarEmblema(0, false), []);

  return null;
}
