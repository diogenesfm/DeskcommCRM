"use client";
/**
 * Só desenha os filhos quando há um `QueryClientProvider` acima. O compositor e
 * o cabeçalho são montados sem provider em vários testes do repo (mesma razão
 * do comentário de `useMarcarComoExemplo` em `ConversationList`); as peças das
 * melhorias de dez/2026 usam react-query e derrubariam esses testes com
 * "No QueryClient set". No app o provider sempre existe.
 */
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, type ReactNode } from "react";

export function SoComQueryClient({ children }: { children: ReactNode }) {
  return useContext(QueryClientContext) ? <>{children}</> : null;
}
