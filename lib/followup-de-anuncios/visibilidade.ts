/**
 * Das conversas dadas, as que a pessoa da sessão pode abrir. Quem responde é a
 * RLS, pelo client da sessão: conexão restrita e conversa de colega ficam de
 * fora do follow-up pela mesma regra da caixa de entrada.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { assertPodeResponderPeloCanal } from "@/lib/channels/acesso-ao-canal";

export async function conversasVisiveis(sessao: SupabaseClient, org: string, ids: string[]): Promise<Set<string>> {
  const pode = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sessao.from("conversations").select("id").eq("organization_id", org).in("id", ids.slice(i, i + 100));
    if (error) throw new Error("Não foi possível conferir o acesso às conversas.");
    for (const c of data ?? []) pode.add(c.id as string);
  }
  return pode;
}

/**
 * A pessoa pode mexer no follow-up desta conversa? Ver não basta: preparar,
 * enviar, pular e cancelar pedem a conversa sob a responsabilidade dela
 * (`fn_can_view_conversation`) e a permissão de responder pela conexão, que
 * recusa com `ApiError` 403. `false` = para ela, a conversa não existe.
 */
export async function podeAgirNaConversa(
  sessao: SupabaseClient,
  quem: { org: string; userId: string; requestId: string },
  conversationId: string,
): Promise<boolean> {
  const { data, error } = await sessao
    .from("conversations")
    .select("assigned_to_user_id, channel_session_id")
    .eq("organization_id", quem.org)
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw new Error("Não foi possível conferir o acesso à conversa.");
  if (!data) return false;
  const { data: alcanca, error: erroDoAlcance } = await sessao.rpc("fn_can_view_conversation", {
    p_org: quem.org,
    p_assigned_to_user_id: data.assigned_to_user_id,
  });
  if (erroDoAlcance) throw new Error("Não foi possível conferir o acesso à conversa.");
  if (alcanca !== true) return false;
  await assertPodeResponderPeloCanal(
    sessao,
    { organization_id: quem.org, actor: { type: "user", id: quem.userId }, requestId: quem.requestId },
    data.channel_session_id as string | null,
  );
  return true;
}
