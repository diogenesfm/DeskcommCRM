/**
 * "Assinar como…" numa conversa (item 6 das melhorias de dez/2026).
 *
 * A assinatura padrão do atendente é o próprio nome (`assinatura.ts`). Com
 * `assinatura_mensagens.nomes_alternativos` configurado, o atendente autorizado
 * (`podeTrocarDeNome`) pode trocar, NUMA conversa, para um desses nomes pelos
 * minutos de `duracao_min` (padrão `DURACAO_DA_ASSINATURA_TEMPORARIA_MIN`). Depois volta sozinho ao nome dele: a linha vence pelo `expira_em`,
 * sem job nenhum. Cada troca é uma linha em `assinaturas_temporarias`, que é
 * também o histórico que o admin vê (quem, em qual conversa, quando, quantas vezes).
 *
 * Escrita só pelo service role (as rotas da API). Leitura de quem usou e do admin.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { DURACAO_DA_ASSINATURA_TEMPORARIA_MIN } from "@/lib/messaging/assinatura";

export interface AssinaturaTemporaria {
  id: string;
  nome: string;
  inicio: string;
  expira_em: string;
}

const COLUNAS = "id, nome, inicio, expira_em";

/** A troca de nome que vale AGORA para esta pessoa nesta conversa, se houver. */
export async function assinaturaTemporariaAtiva(
  admin: SupabaseClient,
  e: { organizationId: string; conversationId: string; userId: string; agora?: Date },
): Promise<AssinaturaTemporaria | null> {
  const agora = (e.agora ?? new Date()).toISOString();
  const { data, error } = await admin
    .from("assinaturas_temporarias")
    .select(COLUNAS)
    .eq("organization_id", e.organizationId)
    .eq("conversation_id", e.conversationId)
    .eq("user_id", e.userId)
    .is("encerrada_em", null)
    .gt("expira_em", agora)
    .order("expira_em", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return data as AssinaturaTemporaria;
}

/** Fim da troca começada agora, com a duração que a organização escolheu (padrão: 60 min). */
export function expiracaoDaAssinaturaTemporaria(
  agora: Date = new Date(),
  duracaoMin: number = DURACAO_DA_ASSINATURA_TEMPORARIA_MIN,
): Date {
  return new Date(agora.getTime() + duracaoMin * 60_000);
}

/**
 * Começa (ou renova) a troca. Uma troca ainda ativa é encerrada antes: o
 * histórico guarda cada clique, e só uma vale por vez.
 */
export async function iniciarAssinaturaTemporaria(
  admin: SupabaseClient,
  e: {
    organizationId: string;
    conversationId: string;
    userId: string;
    nome: string;
    /** Minutos que a troca vale; ausente = `DURACAO_DA_ASSINATURA_TEMPORARIA_MIN`. */
    duracaoMin?: number;
    agora?: Date;
  },
): Promise<AssinaturaTemporaria> {
  const agora = e.agora ?? new Date();
  await encerrarAssinaturaTemporaria(admin, { ...e, agora });
  const { data, error } = await admin
    .from("assinaturas_temporarias")
    .insert({
      organization_id: e.organizationId,
      conversation_id: e.conversationId,
      user_id: e.userId,
      nome: e.nome,
      inicio: agora.toISOString(),
      expira_em: expiracaoDaAssinaturaTemporaria(agora, e.duracaoMin).toISOString(),
    })
    .select(COLUNAS)
    .single();
  if (error || !data) throw new Error(error?.message ?? "assinatura_temporaria_nao_gravada");
  return data as AssinaturaTemporaria;
}

/** Volta ao nome padrão antes da hora. Devolve quantas trocas ativas encerrou. */
export async function encerrarAssinaturaTemporaria(
  admin: SupabaseClient,
  e: { organizationId: string; conversationId: string; userId: string; agora?: Date },
): Promise<number> {
  const agora = (e.agora ?? new Date()).toISOString();
  const { data, error } = await admin
    .from("assinaturas_temporarias")
    .update({ encerrada_em: agora })
    .eq("organization_id", e.organizationId)
    .eq("conversation_id", e.conversationId)
    .eq("user_id", e.userId)
    .is("encerrada_em", null)
    .gt("expira_em", agora)
    .select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length;
}
