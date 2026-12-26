/**
 * A MENSAGEM DE TESTE DO VIGIA não é atendimento.
 *
 * O vigia do servidor (fora do CRM) manda uma mensagem de um número conectado
 * para outro quando um deles fica tempo demais sem receber nada, e procura a
 * chegada dela em `webhook_events_log`. O evento já está arquivado quando a
 * ingestão começa, então basta não transformá-lo em contato, conversa, resposta
 * da IA ou cliente esperando.
 *
 * O texto sozinho não basta: um cliente poderia copiá-lo e a mensagem dele
 * sumiria. Só é teste quando a OUTRA ponta também é um número conectado por
 * este canal na instalação. Na dúvida (banco falhou, remetente sem telefone) a
 * mensagem entra: um teste à vista incomoda, uma mensagem perdida custa caro.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { logger } from "@/lib/logger";

/** O MESMO formato de `texto_do_teste`, em `vigia.py`. */
const TEXTO_DO_TESTE = /^Teste automático do CRM · \d{2}:\d{2} · [0-9A-F]{6}$/;

export function ehTextoDeTesteDoVigia(texto: string | null | undefined): boolean {
  return typeof texto === "string" && TEXTO_DO_TESTE.test(texto.trim());
}

export async function ehTesteDoVigia(
  admin: SupabaseClient,
  texto: string | null | undefined,
  telefoneDaOutraPonta: string | null,
): Promise<boolean> {
  if (!ehTextoDeTesteDoVigia(texto) || !telefoneDaOutraPonta) return false;

  // `channel_sessions.phone_number` não tem forma única: com e sem `+`.
  const grafias = phoneLookupVariants(telefoneDaOutraPonta).flatMap((n) => [n, n.slice(1)]);
  if (grafias.length === 0) return false;

  // Sem filtro de empresa de propósito: o número que testa é de uma empresa e o
  // testado, de outra. Só sai daqui um sim ou não.
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id")
    .eq("provider", "waha")
    .is("archived_at", null)
    .in("phone_number", grafias)
    .limit(1);
  if (error) {
    logger.warn("waha.ingest: não deu para conferir o teste do vigia; a mensagem entra", {
      detail: error.message,
    });
    return false;
  }
  return (data ?? []).length > 0;
}
