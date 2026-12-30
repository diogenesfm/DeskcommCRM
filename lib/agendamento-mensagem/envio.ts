/**
 * ENCAMINHAMENTO DE UMA MENSAGEM AGENDADA (texto, ou anexo com legenda).
 *
 * Usa o mesmo `sendMessageHandler` das campanhas e das automações: a guarda de
 * organização suspensa, o contato que pediu para não receber (`is_blocked`), a
 * janela do canal oficial e a auditoria do envio valem aqui também.
 *
 * O desfecho é `encaminhada`, nunca "enviada": o handler devolve a linha de
 * `messages`, e ela pode estar em `queued` esperando o canal. Quem diz se saiu é
 * o `status` dessa mensagem, lido pela tela através de `message_id`.
 */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { beginServiceAtOrigin } from "@/lib/atendimento/origem";
import { roleAtLeast } from "@/lib/auth/types";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";
import type { SendMessageInput } from "@/lib/schemas";
import { caminhoNaConversa } from "@/lib/avisos-equipe/lote";
import { ORIGEM_AGENDADA } from "@/lib/agendamento-mensagem/origem";

export interface AgendamentoParaEnvio {
  id: string;
  organization_id: string;
  contact_id: string;
  /**
   * A conversa onde o agendamento foi criado. Em GRUPO é ela o destino: o
   * contato de um grupo é só o "dono" do chat, sem telefone, e abrir o
   * atendimento por ele (`beginServiceAtOrigin`) criava uma conversa individual
   * nova, que falhava com "O contato não tem telefone para receber a mensagem".
   */
  conversation_id?: string | null;
  /** A conversa do envio é de grupo (o cron sabe pela escolha da conversa). */
  conversa_de_grupo?: boolean;
  channel_session_id: string;
  created_by_user_id: string | null;
  body: string;
  /**
   * Anexo do aviso à equipe (migration 9517). Mora em `<org>/avisos/…` e é
   * COPIADO para a pasta da conversa a cada envio: o handler só aceita mídia da
   * própria conversa, e a cópia por ocorrência tem nome determinístico, então
   * uma rodada repetida reaproveita o mesmo arquivo.
   */
  midia_path?: string | null;
  midia_tipo?: "image" | "video" | "audio" | "document" | null;
  midia_mime?: string | null;
  midia_nome?: string | null;
  midia_tamanho?: number | null;
  como_voz?: boolean | null;
  /** Só para série: a ocorrência é identificada pela data prevista, não só pelo agendamento. */
  recorrencia?: string | null;
  scheduled_at?: string;
}

/**
 * Id determinístico da mensagem de UMA ocorrência de série. O id do agendamento
 * é o mesmo em todas as ocorrências: reaproveitá-lo faria a 2ª ocorrência achar
 * a mensagem da 1ª no 23505 do handler e devolvê-la sem enviar nada.
 */
export function idDaOcorrencia(agendamentoId: string, previstaPara: string): string {
  const h = createHash("sha256").update(`${agendamentoId}|${previstaPara}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export type DesfechoDoEnvio =
  | { desfecho: "encaminhada"; message_id: string }
  | { desfecho: "falhou"; motivo: string }
  /** Org suspensa, redigida ou arquivada no meio do envio: nada é gravado; o envio espera. */
  | { desfecho: "org_parada" };

/**
 * Quem agendou ainda é da equipe, com papel de atendente ou acima? Conferido na
 * HORA do envio: quem saiu da empresa não continua mandando mensagem por ela.
 *
 * ponytail: confere o vínculo e o papel, não a visibilidade da conversa. A
 * conversa transferida continua mostrando o agendamento para quem a atende
 * agora (a leitura segue a RLS da conversa), e é essa pessoa quem cancela.
 */
export async function autorAindaTemAcesso(admin: SupabaseClient, ag: AgendamentoParaEnvio): Promise<boolean> {
  if (!ag.created_by_user_id) return false;
  const { data, error } = await admin
    .from("user_organizations")
    .select("role")
    .eq("organization_id", ag.organization_id)
    .eq("user_id", ag.created_by_user_id)
    .is("revoked_at", null)
    .maybeSingle();
  if (error) throw new Error(`leitura_do_vinculo_falhou: ${error.message}`);
  return roleAtLeast(data?.role, "agent");
}

export async function encaminharAgendamento(admin: SupabaseClient, ag: AgendamentoParaEnvio): Promise<DesfechoDoEnvio> {
  try {
    // Grupo: a mensagem vai para a conversa do grupo, sem fronteira de
    // atendimento — o mesmo caminho do envio pela caixa de entrada num grupo.
    const doGrupo = ag.conversa_de_grupo && ag.conversation_id ? ag.conversation_id : null;
    const boundary = doGrupo
      ? null
      : await beginServiceAtOrigin(admin, ag.organization_id, ag.contact_id, ag.channel_session_id);
    const conversationId = doGrupo ?? boundary!.conversation_id;
    const serie = Boolean(ag.recorrencia) && ag.recorrencia !== "nenhuma" && Boolean(ag.scheduled_at);
    const idDaMensagem = serie ? idDaOcorrencia(ag.id, ag.scheduled_at as string) : ag.id;
    const chave = serie ? `scheduled:${ag.id}:${ag.scheduled_at}` : `scheduled:${ag.id}`;
    const ctx: HandlerCtx = {
      organization_id: ag.organization_id,
      ...(boundary ? { serviceBoundary: boundary } : {}),
      actor: { type: "webhook_source", id: chave },
      ...(ag.created_by_user_id ? { agendadoPorPessoa: ag.created_by_user_id } : {}),
      // O id da mensagem é o da ocorrência: se a rodada cair depois do envio e
      // antes de gravar o desfecho, a próxima reencontra a MESMA linha em vez de
      // mandar de novo (o handler devolve a linha já enviada no 23505).
      internalMessageId: idDaMensagem,
      requestId: chave,
    };
    const metadata = {
      source: ORIGEM_AGENDADA,
      scheduled_message_id: ag.id,
      idempotency_key: chave,
      ...(ag.created_by_user_id ? { scheduled_by_user_id: ag.created_by_user_id } : {}),
    };
    let input: SendMessageInput;
    if (ag.midia_path && ag.midia_tipo) {
      const naConversa = await copiarMidiaParaConversa(admin, ag, conversationId, idDaMensagem);
      if (!naConversa) return { desfecho: "falhou", motivo: "midia_indisponivel" };
      input = {
        conversation_id: conversationId,
        type: ag.midia_tipo,
        // Áudio sai como voz, sem legenda; nos outros, o texto vai como legenda.
        ...(ag.midia_tipo === "audio" || !ag.body.trim() ? {} : { body: ag.body }),
        media_storage_path: naConversa,
        ...(ag.midia_mime ? { media_mime: ag.midia_mime } : {}),
        ...(ag.midia_nome ? { media_filename: ag.midia_nome } : {}),
        ...(ag.midia_tamanho ? { media_size_bytes: ag.midia_tamanho } : {}),
        metadata,
      };
    } else {
      input = { conversation_id: conversationId, type: "text", body: ag.body, metadata };
    }
    const message = await sendMessageHandler(admin, ctx, input);
    if (message.status === "failed") return { desfecho: "falhou", motivo: "envio_recusado" };
    return { desfecho: "encaminhada", message_id: message.id };
  } catch (err) {
    if (err instanceof OrgNaoOperanteError) return { desfecho: "org_parada" };
    // Só o CÓDIGO: a mensagem de erro pode citar o contato, e a linha fica legível na tela.
    return { desfecho: "falhou", motivo: err instanceof ApiError ? err.code : "erro_no_envio" };
  }
}

/**
 * Copia o anexo do aviso para a pasta da conversa. Nome determinístico por
 * ocorrência: se a rodada cair depois da cópia, a próxima acha o arquivo já lá
 * (o "já existe" do Storage conta como sucesso). `null` = o original sumiu.
 */
async function copiarMidiaParaConversa(
  admin: SupabaseClient,
  ag: AgendamentoParaEnvio,
  conversationId: string,
  idDaMensagem: string,
): Promise<string | null> {
  const origem = ag.midia_path as string;
  if (!origem.startsWith(`${ag.organization_id}/avisos/`)) return null;
  const destino = caminhoNaConversa(ag.organization_id, conversationId, idDaMensagem, origem);
  const { error } = await admin.storage.from("whatsapp-media").copy(origem, destino);
  if (!error) return destino;
  const jaExiste = /exist|duplicate|409/i.test(`${error.message} ${(error as { statusCode?: string }).statusCode ?? ""}`);
  return jaExiste ? destino : null;
}
