/**
 * Eventos `label.chat.added` e `label.chat.deleted` do WAHA: alguém pôs ou tirou
 * uma etiqueta no celular. O payload diz só QUAL etiqueta mudou; a verdade do
 * chat é relida no WAHA (`etiquetasDoChat`), porque o evento pode chegar fora de
 * ordem ou repetido. NUNCA lança: etiqueta é enfeite da conversa, e relançar
 * faria o WAHA reentregar o evento.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { getWahaClient } from "@/lib/waha/client";

import { conversaDoChat, sincronizarEtiquetasDoChat } from "./etiquetas";

export const EVENTOS_DE_ETIQUETA = ["label.chat.added", "label.chat.deleted"] as const;

export async function tratarEventoDeEtiqueta(
  admin: SupabaseClient,
  sessao: { id: string; organization_id: string; waha_session_name?: string | null },
  payload: Record<string, unknown>,
): Promise<void> {
  const chatId = typeof payload.chatId === "string" ? payload.chatId : null;
  const nomeNoCanal = sessao.waha_session_name;
  if (!chatId || !nomeNoCanal) return;
  try {
    const canal = getWahaClient();
    if (!canal) return;
    const alvo = { organizationId: sessao.organization_id, channelSessionId: sessao.id, chatId };
    const conversa = await conversaDoChat(admin, alvo);
    if (!conversa) return;
    await sincronizarEtiquetasDoChat(
      admin,
      canal,
      { organizationId: sessao.organization_id, channelSessionId: sessao.id, nomeNoCanal },
      chatId,
      conversa,
    );
  } catch (err) {
    logger.warn("waha.ingest: etiqueta do WhatsApp não sincronizada", {
      organization_id: sessao.organization_id,
      channel_session_id: sessao.id,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}
