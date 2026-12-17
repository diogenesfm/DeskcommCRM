/**
 * Quantas vezes cada proposta foi aberta pelo link rastreado (migration 9634).
 *
 * Calculado das linhas de `crm_proposal_views` (doutrina DIRC: nada guardado na
 * proposta para sincronizar). Usado pela lista de propostas de UM negócio, que
 * tem poucas propostas; o teto de linhas lidas protege contra uma proposta
 * aberta milhares de vezes por um robô que escapou do filtro.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface AberturasDaProposta {
  visualizacoes: number;
  ultima_visualizacao_em: string | null;
}

export const SEM_ABERTURA: AberturasDaProposta = { visualizacoes: 0, ultima_visualizacao_em: null };

const TETO_DE_LINHAS = 5000;

export async function aberturasDasPropostas(
  supabase: SupabaseClient,
  organizationId: string,
  propostaIds: string[],
): Promise<Map<string, AberturasDaProposta>> {
  const resultado = new Map<string, AberturasDaProposta>();
  if (propostaIds.length === 0) return resultado;
  const { data, error } = await supabase
    .from("crm_proposal_views")
    .select("proposal_id, viewed_at")
    .eq("organization_id", organizationId)
    .in("proposal_id", propostaIds)
    .order("viewed_at", { ascending: false })
    .limit(TETO_DE_LINHAS);
  // Sem a contagem, a lista segue: o número de aberturas é informação a mais,
  // nunca motivo para o dossiê deixar de mostrar as propostas.
  if (error || !data) return resultado;
  for (const linha of data as Array<{ proposal_id: string; viewed_at: string }>) {
    const atual = resultado.get(linha.proposal_id);
    if (atual) atual.visualizacoes += 1;
    else resultado.set(linha.proposal_id, { visualizacoes: 1, ultima_visualizacao_em: linha.viewed_at });
  }
  return resultado;
}
