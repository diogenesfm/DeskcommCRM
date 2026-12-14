/**
 * Leitura das permissões de quem chama (docs/specs/permissoes-por-cargo.md).
 *
 * Uma ida ao banco: `fn_minhas_permissoes(org)` (migration 9629) devolve o
 * cargo, o padrão da empresa para esse cargo e as exceções da pessoa. `null` =
 * não é membro ativo, ou é um cargo fora da grade (`ai_operator`): a rota
 * decide como sempre. Erro de rede ou de RPC LANÇA, e quem chama fecha.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { nivelEfetivo } from "./nivel";
import { recursoPorId } from "./recursos";
import { ehCargo, ehNivel, type Cargo, type Nivel } from "./tipos";

export interface MinhasPermissoes {
  cargo: Cargo;
  cargoPadrao: Record<string, Nivel>;
  pessoa: Record<string, Nivel>;
}

function soNiveis(v: unknown): Record<string, Nivel> {
  const out: Record<string, Nivel> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (ehNivel(n)) out[k] = n;
  }
  return out;
}

/** Converte o jsonb de `fn_minhas_permissoes` (exportada para teste). */
export function deJson(bruto: unknown): MinhasPermissoes | null {
  if (!bruto || typeof bruto !== "object") return null;
  const b = bruto as Record<string, unknown>;
  if (!ehCargo(b.cargo)) return null;
  return { cargo: b.cargo, cargoPadrao: soNiveis(b.cargo_padrao), pessoa: soNiveis(b.pessoa) };
}

export async function lerMinhasPermissoes(supabase: SupabaseClient, org: string): Promise<MinhasPermissoes | null> {
  const { data, error } = await supabase.rpc("fn_minhas_permissoes", { p_org: org });
  if (error) throw new Error(`fn_minhas_permissoes: ${error.message}`);
  return deJson(data);
}

/** Nível efetivo num recurso. Recurso desconhecido não é governado: "gerenciar". */
export function nivelDe(p: MinhasPermissoes, recursoId: string): Nivel {
  const r = recursoPorId(recursoId);
  if (!r) return "gerenciar";
  return nivelEfetivo(r, p.cargo, p.cargoPadrao[recursoId], p.pessoa[recursoId]);
}
