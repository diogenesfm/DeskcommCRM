/**
 * Programa de Parceiros — as dependências reais do pedido de envio.
 *
 * Não há código de envio novo: a conversa abre por `openSharedContactConversation`
 * (o mesmo caminho de `crm_start_conversation_and_send` e da tela) e a mensagem
 * sai por `sendMessageHandler`, com o freio anti-ban dos envios por token
 * (`segurarEnvioPorToken`: espaçamento e teto diário do número). O ator é um
 * token de servidor, então a mensagem nasce `sent_via = 'system'` e entra no
 * reenvio automático quando a conexão volta.
 *
 * `admin` é service role: toda leitura e escrita filtra a organização da
 * configuração, nunca uma vinda do corpo.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ApiError } from "@/lib/api/types";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";
import { encontrarContatoPorTelefoneComBloqueio } from "@/lib/channels/contato-por-telefone";
import { logger } from "@/lib/logger";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";
import {
  depsDoRitmo,
  registrarEnvioPorToken,
  segurarEnvioPorToken,
} from "@/lib/messaging/ritmo-do-envio-por-token";
import { sendMessageSchema } from "@/lib/schemas/messaging";

import type { ConfigDosParceiros } from "./config";
import type { DepsDoPedido, ResultadoDoEnvio } from "./pedido";
import { ETIQUETA_DO_PROGRAMA, telefoneParaOCrm } from "./regras";

export const EVENTO_DA_FILA = "parceiros.whatsapp_na_fila";
export const ENTIDADE_DO_PEDIDO = "parceiros_pedido";
const ATOR = { type: "api_token", id: "programa-de-parceiros", role: "manager" } as const;

function classificarErro(erro: unknown): ResultadoDoEnvio {
  const mensagem = erro instanceof Error ? erro.message : String(erro);
  if (mensagem === "numero_sem_whatsapp") return { ok: false, tipo: "sem_whatsapp", detalhe: mensagem };
  if (mensagem === "contact_personal") return { ok: false, tipo: "optout", detalhe: mensagem };
  // Antes do 403 genérico: a suspensão da conta também é 403, mas não é opt-out.
  if (erro instanceof OrgNaoOperanteError) return { ok: false, tipo: "org_parada", detalhe: erro.code };
  if (erro instanceof ApiError) {
    if (erro.status === 403) return { ok: false, tipo: "optout", detalhe: erro.code };
    if (erro.code === "numero_sem_whatsapp") return { ok: false, tipo: "sem_whatsapp", detalhe: erro.code };
    if (erro.status === 429) {
      const liberaEm = typeof erro.details?.libera_em === "string" ? new Date(erro.details.libera_em) : undefined;
      return {
        ok: false,
        tipo: "temporario",
        detalhe: `limite_do_numero:${String(erro.details?.motivo ?? "")}`,
        liberaEm: liberaEm && Number.isFinite(liberaEm.getTime()) ? liberaEm : undefined,
      };
    }
    return { ok: false, tipo: "temporario", detalhe: `${erro.status}:${erro.code}` };
  }
  return { ok: false, tipo: "temporario", detalhe: mensagem.slice(0, 200) };
}

export function depsDoPedidoSupabase(
  admin: SupabaseClient,
  config: ConfigDosParceiros,
  requestId: string,
): DepsDoPedido {
  const org = config.organizationId;
  return {
    agora: () => new Date(),

    async reservar(pedido) {
      const { data, error } = await admin
        .from("parceiros_whatsapp_pedidos")
        .insert({
          organization_id: org,
          pedido_id: pedido.pedidoId,
          telefone: pedido.telefone,
          texto: pedido.texto,
          modelo: pedido.modelo,
          parametros: pedido.parametros,
          origem: pedido.origem,
        })
        .select("id")
        .single();
      if (error) {
        if (error.code === "23505") return "repetido";
        throw new Error(error.message);
      }
      return { id: (data as { id: string }).id };
    },

    async marcar(id, campos) {
      const { error } = await admin
        .from("parceiros_whatsapp_pedidos")
        .update({ ...campos, updated_at: new Date().toISOString() })
        .eq("organization_id", org)
        .eq("id", id);
      if (error) throw new Error(error.message);
    },

    async liberar(id) {
      await admin.from("parceiros_whatsapp_pedidos").delete().eq("organization_id", org).eq("id", id);
    },

    async situacaoDoContato(telefoneDoCrm) {
      const contato = await encontrarContatoPorTelefoneComBloqueio(admin, org, telefoneDoCrm);
      if (!contato) return null;
      const { data } = await admin
        .from("contacts")
        .select("phone_whatsapp")
        .eq("organization_id", org)
        .eq("id", contato.id)
        .maybeSingle();
      return {
        bloqueado: contato.is_blocked === true,
        pessoal: contato.is_personal === true,
        semWhatsapp: (data as { phone_whatsapp?: string | null } | null)?.phone_whatsapp === "nao",
      };
    },

    async enviar(pedido) {
      try {
        const mensagem = sendMessageSchema.parse({
          conversation_id: "00000000-0000-0000-0000-000000000000",
          type: "text",
          body: pedido.texto,
        });
        const ritmo = await depsDoRitmo(admin);
        const segurado = await segurarEnvioPorToken(ritmo, {
          organizationId: org,
          channelSessionId: config.channelSessionId,
          requestId,
        });
        const aberta = await openSharedContactConversation(admin, org, {
          channel_session_id: config.channelSessionId,
          phone_number: telefoneParaOCrm(pedido.telefone),
        });
        const enviada = await sendMessageHandler(
          admin,
          { organization_id: org, actor: ATOR, requestId },
          { ...mensagem, conversation_id: aberta.conversation_id },
        );
        await registrarEnvioPorToken(ritmo, org, segurado, enviada.status);

        // A etiqueta é o registro do programa no histórico do contato. Falhar
        // aqui não desfaz o envio: só fica no log.
        const { error: erroDaEtiqueta } = await admin.rpc("fn_contato_adicionar_etiquetas", {
          p_org: org,
          p_contato: aberta.contact_id,
          p_etiquetas: [ETIQUETA_DO_PROGRAMA],
        });
        if (erroDaEtiqueta) {
          logger.warn("[parceiros] mensagem enviada, mas a etiqueta não foi gravada", {
            organizationId: org,
            contactId: aberta.contact_id,
            error: erroDaEtiqueta.message,
          });
        }

        // A mensagem existe no CRM e falhou no transporte. Não se tenta de novo
        // sozinho: se a conexão caiu no meio, ela pode ter saído, e envio em
        // dobro é pior que não envio. Fica visível na conversa, com o botão de
        // reenviar.
        if (enviada.status === "failed") {
          return { ok: false, tipo: "incerto", detalhe: enviada.error_code ?? "falha_no_envio" };
        }
        return {
          ok: true,
          messageId: enviada.id,
          conversationId: aberta.conversation_id,
          contactId: aberta.contact_id,
          status: enviada.status,
        };
      } catch (erro) {
        return classificarErro(erro);
      }
    },

    async agendarFila(reservaId, quando) {
      const { error } = await admin.from("event_log").insert({
        organization_id: org,
        event_type: EVENTO_DA_FILA,
        entity_kind: ENTIDADE_DO_PEDIDO,
        entity_id: reservaId,
        payload: { pedido: reservaId },
        next_attempt_at: quando.toISOString(),
      });
      if (error) throw new Error(error.message);
    },
  };
}
