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
import { anexosDaLinha, indiceComLegenda, type AnexoAgendado } from "@/lib/agendamento-mensagem/anexos";
import { CHAVE_DA_FALHA_DE_ENVIO } from "@/lib/channels/falha-de-envio";
import { MOTIVO_CANAL_INALCANCAVEL } from "@/lib/channels/envio-nao-chegou";
import { MOTIVO_CONEXAO_FORA } from "@/lib/messaging/fila-ao-reconectar";
import { ORIGEM_AGENDADA } from "@/lib/agendamento-mensagem/origem";
import { midiaDoAgendamentoDaEmpresa } from "@/lib/agendamento-mensagem/schema";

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
  /** Do 2º anexo em diante (migration 9659). Cada anexo sai como uma mensagem. */
  anexos_extras?: AnexoAgendado[] | null;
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

/** O 1º anexo usa o id da ocorrência; os outros derivam dele, também determinísticos. */
export function idDoAnexo(idDaMensagem: string, indice: number): string {
  return indice === 0 ? idDaMensagem : idDaOcorrencia(idDaMensagem, `anexo|${indice}`);
}

/**
 * Um agendamento ainda pendente que já tentou sair chegou a criar mensagem? Só
 * acontece com vários anexos, quando o envio parou depois do primeiro.
 */
export async function envioJaComecou(admin: SupabaseClient, org: string, agendamentoId: string): Promise<boolean | "erro"> {
  const { data: ag, error } = await admin
    .from("mensagens_agendadas")
    .select("recorrencia, scheduled_at, tentativas")
    .eq("organization_id", org)
    .eq("id", agendamentoId)
    .maybeSingle();
  if (error) return "erro";
  if (!ag?.tentativas) return false;
  const id = ag.recorrencia && ag.recorrencia !== "nenhuma" ? idDaOcorrencia(agendamentoId, ag.scheduled_at as string) : agendamentoId;
  const { data: mensagem, error: erroDaMensagem } = await admin
    .from("messages")
    .select("id")
    .eq("organization_id", org)
    .eq("id", id)
    .maybeSingle();
  return erroDaMensagem ? "erro" : mensagem !== null;
}

export type DesfechoDoEnvio =
  | { desfecho: "encaminhada"; message_id: string }
  /** Com `message_id`, a mensagem existe e falhou; sem ele, nem chegou a existir. */
  | { desfecho: "falhou"; motivo: string; message_id?: string }
  /** Org suspensa, redigida ou arquivada no meio do envio: nada é gravado; o envio espera. */
  | { desfecho: "org_parada" }
  /** Outra rodada assumiu o agendamento no meio dos anexos: esta para, sem gravar nada. */
  | { desfecho: "trava_perdida" };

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

/**
 * A linha ficou em `queued` porque o canal não foi alcançado. O texto sai pela fila
 * de reconexão; o ANEXO não, porque aquele caminho só manda texto. Vira falha com a
 * marca de que nada saiu, e a nova tentativa cuida dela. `false` = não era o caso.
 */
export async function pararDeEsperarNaFila(admin: SupabaseClient, org: string, messageId: string): Promise<boolean> {
  const { data: linha } = await admin
    .from("messages")
    .select("id, metadata")
    .eq("organization_id", org)
    .eq("id", messageId)
    .eq("status", "queued")
    .maybeSingle();
  const { queued_reason: motivo, ...metadata } = (linha?.metadata ?? {}) as Record<string, unknown>;
  if (motivo !== MOTIVO_CANAL_INALCANCAVEL && motivo !== MOTIVO_CONEXAO_FORA) return false;
  const { data } = await admin
    .from("messages")
    .update({
      status: "failed",
      error_code: "canal_fora_do_ar",
      error_message: "O número estava fora do ar.",
      metadata: { ...metadata, [CHAVE_DA_FALHA_DE_ENVIO]: { natureza: "transitoria", nao_chegou: true } },
    })
    .eq("organization_id", org)
    .eq("id", messageId)
    .eq("status", "queued")
    .select("id")
    .maybeSingle();
  return data !== null;
}

/**
 * Uma rodada anterior caiu no meio deste envio: a linha existe, em fila e sem
 * motivo. Não dá para saber se saiu, então ela vira falha sem confirmação em vez de
 * sair de novo. `true` = era o caso.
 */
async function interrompidaNoMeio(admin: SupabaseClient, org: string, messageId: string): Promise<boolean> {
  const { data: linha } = await admin
    .from("messages")
    .select("id, metadata")
    .eq("organization_id", org)
    .eq("id", messageId)
    .eq("status", "queued")
    .maybeSingle();
  if (!linha || ((linha.metadata ?? {}) as Record<string, unknown>).queued_reason) return false;
  const { data } = await admin
    .from("messages")
    .update({ status: "failed", error_code: "send_timeout", error_message: "" })
    .eq("organization_id", org)
    .eq("id", messageId)
    .eq("status", "queued")
    .select("id")
    .maybeSingle();
  return data !== null;
}

export async function encaminharAgendamento(
  admin: SupabaseClient,
  ag: AgendamentoParaEnvio,
  /** Renova a trava da rodada antes de cada mensagem. `false` = outra rodada assumiu. */
  aindaMinha: () => Promise<boolean> = async () => true,
): Promise<DesfechoDoEnvio> {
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
    const ctxBase: HandlerCtx = {
      organization_id: ag.organization_id,
      ...(boundary ? { serviceBoundary: boundary } : {}),
      actor: { type: "webhook_source", id: chave },
      ...(ag.created_by_user_id ? { agendadoPorPessoa: ag.created_by_user_id } : {}),
      requestId: chave,
    };
    const metadata = {
      source: ORIGEM_AGENDADA,
      scheduled_message_id: ag.id,
      idempotency_key: chave,
      ...(ag.created_by_user_id ? { scheduled_by_user_id: ag.created_by_user_id } : {}),
    };
    const anexos = anexosDaLinha(ag);
    const comLegenda = indiceComLegenda(anexos);
    const inputs: SendMessageInput[] = [];
    // Todos os arquivos primeiro: um que sumiu para tudo ANTES de o cliente receber metade.
    for (const [i, anexo] of anexos.entries()) {
      const naConversa = await copiarMidiaParaConversa(admin, ag.organization_id, anexo.path, conversationId, idDoAnexo(idDaMensagem, i));
      if (!naConversa) return { desfecho: "falhou", motivo: "midia_indisponivel" };
      inputs.push({
        conversation_id: conversationId,
        type: anexo.tipo,
        // Áudio sai como voz, sem legenda; o texto vai no primeiro dos outros.
        ...(i === comLegenda && ag.body.trim() ? { body: ag.body } : {}),
        media_storage_path: naConversa,
        media_mime: anexo.mime,
        ...(anexo.nome ? { media_filename: anexo.nome } : {}),
        ...(anexo.tamanho > 1 ? { media_size_bytes: anexo.tamanho } : {}),
        metadata,
      });
    }
    if (inputs.length === 0) inputs.push({ conversation_id: conversationId, type: "text", body: ag.body, metadata });

    let primeira: string | null = null;
    let falhou: string | null = null;
    for (const [i, input] of inputs.entries()) {
      // O id de cada mensagem é determinístico: se a rodada cair no meio, a próxima
      // reencontra as MESMAS linhas em vez de mandar de novo (o handler devolve a
      // linha já enviada, ou já falha, no 23505).
      if (!(await aindaMinha())) return { desfecho: "trava_perdida" };
      const id = idDoAnexo(idDaMensagem, i);
      if (await interrompidaNoMeio(admin, ag.organization_id, id)) {
        falhou ??= id;
        continue;
      }
      const message = await sendMessageHandler(admin, { ...ctxBase, internalMessageId: id }, input);
      primeira ??= message.id;
      const semSaida =
        message.status === "queued" && input.type !== "text" && (await pararDeEsperarNaFila(admin, ag.organization_id, message.id));
      if (message.status === "failed" || semSaida) falhou ??= message.id;
    }
    if (falhou) return { desfecho: "falhou", motivo: "envio_recusado", message_id: falhou };
    return { desfecho: "encaminhada", message_id: primeira as string };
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
  organizationId: string,
  origem: string,
  conversationId: string,
  idDaMensagem: string,
): Promise<string | null> {
  if (!midiaDoAgendamentoDaEmpresa(origem, organizationId)) return null;
  const destino = caminhoNaConversa(organizationId, conversationId, idDaMensagem, origem);
  const { error } = await admin.storage.from("whatsapp-media").copy(origem, destino);
  if (!error) return destino;
  const jaExiste = /exist|duplicate|409/i.test(`${error.message} ${(error as { statusCode?: string }).statusCode ?? ""}`);
  return jaExiste ? destino : null;
}
