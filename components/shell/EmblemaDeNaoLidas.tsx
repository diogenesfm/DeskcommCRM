"use client";
/**
 * Mantém o número de conversas com mensagens não lidas no ícone do app
 * (barra de tarefas). Não desenha nada. Conta as MESMAS conversas do número
 * vermelho do menu, com o que a pessoa escolheu contar em Notificações.
 *
 * Desligado, ou sem sessão e cliente de consultas, não monta nada que dependa deles:
 * a casca continua igual nesses casos.
 */
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useState } from "react";

import { useAuthOpcional } from "@/hooks/auth/AuthProvider";
import { useConversationCounts } from "@/hooks/inbox/useConversationCounts";
import { aplicarEmblema, emblemaLigado, EVENTO_DO_EMBLEMA } from "@/lib/pwa/emblema-do-app";

export function EmblemaDeNaoLidas() {
  const auth = useAuthOpcional();
  const queryClient = useContext(QueryClientContext);
  const [ligado, setLigado] = useState(false);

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

  const orgId = auth?.activeOrg?.orgId ?? null;
  // Sem sessão ou sem cliente de consultas (casca montada isolada), não conta.
  return ligado && orgId && queryClient ? <ContadorDoEmblema orgId={orgId} /> : null;
}

function ContadorDoEmblema({ orgId }: { orgId: string }) {
  const { data } = useConversationCounts(orgId);
  const naoLidas = data?.mensagens_nao_lidas?.conversas ?? 0;

  useEffect(() => {
    aplicarEmblema(naoLidas, true);
  }, [naoLidas]);

  // Desligar o emblema ou sair do CRM não deixa número velho no ícone.
  useEffect(() => () => aplicarEmblema(0, false), []);

  return null;
}
