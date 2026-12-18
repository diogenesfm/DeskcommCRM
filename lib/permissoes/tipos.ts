/**
 * Tipos das permissões por cargo e por pessoa (docs/specs/permissoes-por-cargo.md).
 *
 * Três níveis por recurso: "nenhum" (Não acessa), "ver" (Só vê), "gerenciar"
 * (Gerencia). O cargo é o papel do vínculo, sem o `ai_operator` (papel de
 * máquina, fora da grade).
 */
import type { Role } from "@/lib/auth/types";

export type Nivel = "nenhum" | "ver" | "gerenciar";

export type Cargo = Exclude<Role, "ai_operator">;

export const CARGOS: readonly Cargo[] = ["viewer", "agent", "manager", "admin"];

/** Cargos que a empresa pode ajustar: o Administrador é sempre "gerenciar". */
export const CARGOS_AJUSTAVEIS: readonly Exclude<Cargo, "admin">[] = ["viewer", "agent", "manager"];

export const NIVEIS: readonly Nivel[] = ["nenhum", "ver", "gerenciar"];

export const ORDEM_DO_NIVEL: Record<Nivel, number> = { nenhum: 0, ver: 1, gerenciar: 2 };

export function ehNivel(v: unknown): v is Nivel {
  return typeof v === "string" && (NIVEIS as readonly string[]).includes(v);
}

export function ehCargo(v: unknown): v is Cargo {
  return typeof v === "string" && (CARGOS as readonly string[]).includes(v);
}

export function menorNivel(a: Nivel, b: Nivel): Nivel {
  return ORDEM_DO_NIVEL[a] <= ORDEM_DO_NIVEL[b] ? a : b;
}

export function maiorNivel(a: Nivel, b: Nivel): Nivel {
  return ORDEM_DO_NIVEL[a] >= ORDEM_DO_NIVEL[b] ? a : b;
}
