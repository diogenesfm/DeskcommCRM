"use client";

/**
 * O nível de quem está na tela num recurso da grade de permissões
 * (docs/specs/permissoes-por-cargo.md), para esconder botões de edição em
 * "Só vê". Apresentação: a porta em `proxy.ts` recusa de qualquer jeito.
 *
 * Sem permissões carregadas (fora do layout de `/app`, ou leitura que falhou),
 * devolve "gerenciar": a tela fica como era e o servidor decide.
 */
import { useAuthOpcional } from "@/hooks/auth/AuthProvider";
import { nivelDe } from "@/lib/permissoes/ler";
import type { Nivel } from "@/lib/permissoes/tipos";

export function usePermissao(recursoId: string): Nivel {
  const ctx = useAuthOpcional();
  const p = ctx?.activeOrg?.permissoes;
  if (!p) return "gerenciar";
  if (ctx?.user.is_platform_admin && !ctx.user.support) return "gerenciar";
  return nivelDe(p, recursoId);
}

/** Atalho: pode editar? */
export function usePodeGerenciar(recursoId: string): boolean {
  return usePermissao(recursoId) === "gerenciar";
}
