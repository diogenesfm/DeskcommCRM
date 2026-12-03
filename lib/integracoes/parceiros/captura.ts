/**
 * Programa de Parceiros — o código de indicação na primeira mensagem.
 *
 * O link do parceiro abre o WhatsApp da clínica com uma mensagem pronta que traz
 * o código (UBR-001, PAC-7KQ2M ou o do voucher). Na PRIMEIRA mensagem do contato
 * que chega pelo número do programa, o código vai para
 * `contacts.custom_fields.parceiros_codigo` — é por ele que os avisos de etapa
 * sabem que o lead é do programa.
 *
 * Primeiro toque vence: se o contato já tem código, ele não é trocado.
 * Nunca lança: a mensagem já está gravada quando isto roda (ver pos-entrada).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ehAPrimeiraMensagemDoContato } from "@/lib/leads/origem-do-site";
import { logger } from "@/lib/logger";

import { configDaCaptura } from "./config";
import { CAMPO_DO_CODIGO, CAMPO_DO_TIPO_DO_CODIGO, extrairCodigoDeIndicacao } from "./regras";

export interface MensagemRecebida {
  organizationId: string;
  contactId: string;
  channelSessionId: string;
  messageId: string | null;
  texto: string | null;
}

export async function capturarCodigoDeIndicacao(
  admin: SupabaseClient,
  mensagem: MensagemRecebida,
  config = configDaCaptura(),
): Promise<boolean> {
  try {
    if (!config) return false;
    if (mensagem.organizationId !== config.organizationId) return false;
    if (mensagem.channelSessionId !== config.channelSessionId) return false;
    const achado = extrairCodigoDeIndicacao(mensagem.texto);
    if (!achado) return false;
    if (
      !(await ehAPrimeiraMensagemDoContato(admin, mensagem.organizationId, mensagem.contactId, mensagem.messageId))
    ) {
      return false;
    }

    const { data, error } = await admin
      .from("contacts")
      .select("custom_fields")
      .eq("organization_id", mensagem.organizationId)
      .eq("id", mensagem.contactId)
      .maybeSingle();
    if (error || !data) return false;
    const atuais = ((data as { custom_fields: Record<string, unknown> | null }).custom_fields ?? {}) as Record<
      string,
      unknown
    >;
    if (typeof atuais[CAMPO_DO_CODIGO] === "string" && atuais[CAMPO_DO_CODIGO]) return false;

    const { error: erroDaGravacao } = await admin
      .from("contacts")
      .update({
        custom_fields: { ...atuais, [CAMPO_DO_CODIGO]: achado.codigo, [CAMPO_DO_TIPO_DO_CODIGO]: achado.tipo },
      })
      .eq("organization_id", mensagem.organizationId)
      .eq("id", mensagem.contactId);
    if (erroDaGravacao) {
      logger.warn("[parceiros] código de indicação lido, mas não gravado", {
        organizationId: mensagem.organizationId,
        contactId: mensagem.contactId,
        error: erroDaGravacao.message,
      });
      return false;
    }
    logger.info("[parceiros] código de indicação gravado no contato", {
      organizationId: mensagem.organizationId,
      contactId: mensagem.contactId,
      tipo: achado.tipo,
    });
    return true;
  } catch (erro) {
    logger.warn("[parceiros] falha ao ler o código de indicação (a mensagem entra assim mesmo)", {
      organizationId: mensagem.organizationId,
      error: erro instanceof Error ? erro.message : String(erro),
    });
    return false;
  }
}
