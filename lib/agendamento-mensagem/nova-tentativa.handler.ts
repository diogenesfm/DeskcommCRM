/**
 * A MENSAGEM AGENDADA QUE FALHOU SAI DE NOVO: até 2 vezes, 3 minutos entre elas,
 * na MESMA linha. Se não sair, quem agendou é avisado.
 *
 * Consome `message.failed`, que já nasce nos dois momentos em que uma mensagem
 * falha: na hora do envio e depois, quando o canal devolve erro de entrega. Cada
 * nova falha emite o seu próprio evento, então a contagem mora na linha
 * (`metadata.agendada_tentativas`). O cron das agendadas chama a mesma função
 * logo depois de gravar a falha, porque nem toda recusa de pré-voo emite evento.
 *
 * O que falha ANTES de existir mensagem (anexo que não abriu, contato
 * bloqueado) não passa por aqui: quem repete é o próprio cron.
 *
 * ── O que impede o envio em dobro
 *  1. só age em linha que AINDA está `failed` depois da espera: confirmação de
 *     entrega atrasada e "Reenviar agora" tiram a linha dali;
 *  2. a espera conta do `updated_at`, e a trava é um UPDATE que só pega se a linha
 *     está como foi lida, como no reenvio pela bolha;
 *  3. sem prova de que não chegou (`pode_ter_chegado`) nada é reenviado sozinho;
 *  4. se a mensagem aparece na conversa como saída de fora do CRM (o eco de um
 *     envio que o canal disse ter falhado), ela chegou: não sai de novo;
 *  5. o resgate de fila do worker não toca em agendada em voo (`redriveQueued`).
 *
 * Cancelar o agendamento durante a espera para tudo. Com a conexão fora do ar, a
 * tentativa espera por ela sem ser gasta, até `TETO_SEM_CONEXAO_MS`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { avisarAgendadaNaoEntregue, type MotivoDoAviso } from "@/lib/agendamento-mensagem/aviso-de-falha";
import { autorAindaTemAcesso, pararDeEsperarNaFila } from "@/lib/agendamento-mensagem/envio";
import {
  ESPERA_DA_NOVA_TENTATIVA_MS,
  MAX_NOVAS_TENTATIVAS,
  tratamentoDaFalha,
} from "@/lib/agendamento-mensagem/nova-tentativa";
import { origemAgendada, type OrigemAgendada } from "@/lib/agendamento-mensagem/origem";
import { autorPodeResponder } from "@/lib/agendamento-mensagem/permissao-do-autor";
import { outraEmFalha, registrarReenvioDoAgendamento } from "@/lib/agendamento-mensagem/reenvio";
import { ApiError } from "@/lib/api/types";
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { CHAVE_DA_FALHA_DE_ENVIO } from "@/lib/channels/falha-de-envio";
import { logger } from "@/lib/logger";
import { COLUNAS_DO_REENVIO, corpoDoReenvio, type LinhaDaMensagem } from "@/lib/messaging/reenvio-desacelerado.handler";
import { createAdminClient } from "@/lib/supabase/admin";

const CONSUMER_KEY = "messages.agendada_nova_tentativa";
const ESPERA_DE_LEITURA_MS = 60_000;
/** Quanto a nova tentativa espera a conexão voltar antes de avisar quem agendou. */
const TETO_SEM_CONEXAO_MS = 60 * 60_000;
/** Em voo há mais que isto: o processo caiu no meio do envio. */
const EM_VOO_MS = 5 * 60_000;

interface Linha extends LinhaDaMensagem {
  external_id: string | null;
  error_code: string | null;
  error_message: string | null;
}

const resultado = (status: HandlerResult["status"], detail: string, retryAt?: number): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  detail,
  ...(retryAt === undefined ? {} : { retry_at: new Date(retryAt).toISOString() }),
});

/** Grava no agendamento (e na ocorrência, em série) o que a tela mostra. Só rótulo: falha vai ao log. */
async function anotarNoAgendamento(
  admin: SupabaseClient,
  org: string,
  origem: OrigemAgendada,
  patch: { status?: "falhou"; motivo?: string; message_id?: string; nova_tentativa_em: string | null },
): Promise<void> {
  let linha = admin
    .from("mensagens_agendadas")
    .update(patch)
    .eq("id", origem.agendamentoId)
    .eq("organization_id", org)
    .in("status", ["encaminhada", "falhou"]);
  // Série: a linha só é desta ocorrência quando ela foi a última.
  if (origem.previstaPara) linha = linha.eq("scheduled_at", origem.previstaPara);
  const { error } = await linha;
  if (error) logger.warn("[mensagens-agendadas] nova tentativa não anotada", { agendamento: origem.agendamentoId, erro: error.message });

  const { nova_tentativa_em: _so_na_linha, ...daOcorrencia } = patch;
  if (!origem.previstaPara || Object.keys(daOcorrencia).length === 0) return;
  const { error: erroDaSerie } = await admin
    .from("mensagens_agendadas_envios")
    .update(daOcorrencia)
    .eq("agendamento_id", origem.agendamentoId)
    .eq("organization_id", org)
    .eq("prevista_para", origem.previstaPara);
  if (erroDaSerie) logger.warn("[mensagens-agendadas] ocorrência não anotada", { agendamento: origem.agendamentoId, erro: erroDaSerie.message });
}

export async function tratarFalhaDaAgendada(
  org: string,
  messageId: string,
  deps: { admin?: SupabaseClient; agora?: () => number; enviar?: typeof sendMessageHandler } = {},
): Promise<HandlerResult> {
  const agora = deps.agora?.() ?? Date.now();
  const admin = deps.admin ?? createAdminClient();
  const depois = (motivo: string) => resultado("retry", motivo, agora + ESPERA_DE_LEITURA_MS);

  const { data, error } = await admin
    .from("messages")
    .select(`${COLUNAS_DO_REENVIO}, external_id, error_code, error_message`)
    .eq("organization_id", org)
    .eq("id", messageId)
    .maybeSingle();
  if (error) return depois(`leitura da mensagem falhou: ${error.message}`);
  const m = data as unknown as Linha | null;
  const origem = m ? origemAgendada(m) : null;
  if (!m || !origem) return resultado("skipped", "nao_e_agendada");
  if (m.status === "queued" && m.metadata?.agendada_tentativas && !m.metadata.queued_reason) {
    // Uma nova tentativa em voo. Se o processo caiu no meio dela, ninguém sabe se
    // saiu: depois de um tempo vira falha sem confirmação, e quem agendou confere.
    const parada = Date.parse(m.updated_at) + EM_VOO_MS;
    if (agora < parada) return resultado("retry", "tentativa_em_voo", parada);
    await admin
      .from("messages")
      .update({ status: "failed", error_code: "send_timeout", error_message: "" })
      .eq("organization_id", org)
      .eq("id", m.id)
      .eq("status", "queued")
      .eq("updated_at", m.updated_at);
    return tratarFalhaDaAgendada(org, messageId, deps);
  }
  if (m.status !== "failed") return resultado("skipped", "ja_nao_esta_em_falha");
  if (m.metadata?.agendada_avisada_em) return resultado("skipped", "ja_avisada");

  const { data: conversa, error: erroDaConversa } = await admin
    .from("conversations")
    .select("channel_session_id, contacts:contact_id(is_anonymized), channel_sessions:channel_session_id(status)")
    .eq("organization_id", org)
    .eq("id", m.conversation_id)
    .maybeSingle();
  if (erroDaConversa) return depois(`leitura da conversa falhou: ${erroDaConversa.message}`);
  const contato = conversa?.contacts as unknown as { is_anonymized: boolean | null } | null;
  if (!conversa || contato?.is_anonymized) return resultado("skipped", "contato_anonimizado");

  const { data: agendamento, error: erroDoAgendamento } = await admin
    .from("mensagens_agendadas")
    .select("status, motivo, scheduled_at, tz")
    .eq("organization_id", org)
    .eq("id", origem.agendamentoId)
    .maybeSingle();
  if (erroDoAgendamento) return depois(`leitura do agendamento falhou: ${erroDoAgendamento.message}`);
  if (agendamento?.status === "cancelada" && agendamento.motivo === "cancelada_pelo_atendente") {
    return resultado("skipped", "agendamento_cancelado");
  }

  const feitas = typeof m.metadata?.agendada_tentativas === "number" ? m.metadata.agendada_tentativas : 0;

  /** Uma vez por mensagem: a marca na linha é a trava entre o evento e o cron. */
  const avisar = async (linha: Linha, motivo: MotivoDoAviso): Promise<HandlerResult> => {
    const { data: marcada } = await admin
      .from("messages")
      .update({ metadata: { ...(linha.metadata ?? {}), agendada_avisada_em: new Date(agora).toISOString() } })
      .eq("organization_id", org)
      .eq("id", linha.id)
      .eq("status", "failed")
      .eq("updated_at", linha.updated_at)
      .select("id")
      .maybeSingle();
    // Alguém mexeu na linha (o outro caminho, um aviso de entrega): relê e decide de novo.
    if (!marcada) return depois("linha_mudou_antes_do_aviso");
    // Vários anexos: cada um é uma mensagem, mas quem agendou recebe UM aviso.
    let jaAvisou = false;
    try {
      jaAvisou = (await outraEmFalha(admin, org, linha))?.avisada === true;
    } catch {
      // Sem conseguir ler, avisa: aviso repetido é melhor que nenhum.
    }
    const avisou = jaAvisou || await avisarAgendadaNaoEntregue(admin, {
      organizationId: org,
      conversationId: linha.conversation_id,
      autorId: origem.autorId,
      previstaPara: origem.previstaPara ?? (agendamento?.scheduled_at as string | undefined) ?? linha.created_at,
      tz: (agendamento?.tz as string | undefined) ?? null,
      motivo,
    });
    if (!avisou) {
      await admin
        .from("messages")
        .update({ metadata: linha.metadata ?? {} })
        .eq("organization_id", org)
        .eq("id", linha.id)
        .eq("status", "failed");
      return depois("aviso_nao_gravado");
    }
    await anotarNoAgendamento(admin, org, origem, {
      status: "falhou",
      motivo: motivo === "pode_ter_chegado" || motivo === "sem_acesso" ? motivo : "envio_recusado",
      message_id: linha.id,
      nova_tentativa_em: null,
    });
    return resultado("ok", `avisado_${motivo}`);
  };

  const tratamento = tratamentoDaFalha(m);
  if (tratamento !== "tentar") return avisar(m, tratamento);
  if (feitas >= MAX_NOVAS_TENTATIVAS) return avisar(m, "esgotou");

  const quando = Date.parse(m.updated_at) + ESPERA_DA_NOVA_TENTATIVA_MS;
  if (agora < quando) {
    await anotarNoAgendamento(admin, org, origem, { message_id: m.id, nova_tentativa_em: new Date(quando).toISOString() });
    return resultado("retry", "esperando_a_nova_tentativa", quando);
  }

  // Conexão fora do ar: a tentativa não é gasta à toa, espera a volta.
  const conexao = conversa.channel_sessions as unknown as { status: string | null } | null;
  if (conexao?.status !== "WORKING") {
    if (agora >= Date.parse(m.updated_at) + TETO_SEM_CONEXAO_MS) return avisar(m, "numero_desconectado");
    return depois("conexao_fora_do_ar");
  }

  // O canal disse que falhou, mas a mensagem apareceu na conversa vinda de fora do
  // CRM: é o eco dela. Chegou.
  let eco = admin
    .from("messages")
    .select("id")
    .eq("organization_id", org)
    .eq("conversation_id", m.conversation_id)
    .eq("sent_via", "external_device")
    .eq("type", m.type)
    .gte("created_at", m.created_at);
  if (m.type === "text" && m.body) eco = eco.eq("body", m.body);
  const { data: ecos, error: erroDoEco } = await eco.limit(1);
  if (erroDoEco) return depois(`leitura do eco falhou: ${erroDoEco.message}`);
  if (ecos?.length) return avisar(m, "pode_ter_chegado");

  const corpo = corpoDoReenvio(org, m);
  if (!corpo) return avisar(m, "nao_adianta");
  // Quem agendou ainda pode mandar por este número? A mesma pergunta do cron.
  const autor = {
    id: origem.agendamentoId,
    organization_id: org,
    contact_id: m.contact_id ?? "",
    channel_session_id: conversa.channel_session_id as string,
    created_by_user_id: origem.autorId,
    body: "",
  };
  try {
    if (!(await autorAindaTemAcesso(admin, autor)) || !(await autorPodeResponder(admin, autor))) return avisar(m, "sem_acesso");
  } catch (err) {
    return depois(`permissao_nao_lida: ${err instanceof Error ? err.message : String(err)}`);
  }

  // A TRAVA, igual à do reenvio pela bolha. `external_id` sai para o eco deste
  // envio não ser lido como resposta digitada no celular.
  const metadata: Record<string, unknown> = { ...(m.metadata ?? {}), agendada_tentativas: feitas + 1 };
  delete metadata.queued_reason;
  const { data: travada } = await admin
    .from("messages")
    .update({ status: "queued", error_code: null, error_message: null, external_id: null, metadata })
    .eq("organization_id", org)
    .eq("id", m.id)
    .eq("status", "failed")
    .eq("updated_at", m.updated_at)
    .select("id, updated_at")
    .maybeSingle();
  if (!travada) return depois("outro_reenvio_em_curso");

  const chave = `${String(m.metadata?.idempotency_key ?? `scheduled:${origem.agendamentoId}`)}:tentativa:${feitas + 1}`;
  let status: string;
  try {
    const enviada = await (deps.enviar ?? sendMessageHandler)(
      admin,
      {
        organization_id: org,
        actor: { type: "webhook_source", id: chave },
        ...(origem.autorId ? { agendadoPorPessoa: origem.autorId } : {}),
        internalMessageId: m.id,
        requestId: chave,
      },
      corpo,
    );
    status = enviada.status;
  } catch (err) {
    // Recusa ANTES de tocar o canal, sem evento próprio: a linha volta a falha e
    // ESTE evento segue dono da próxima tentativa.
    await admin
      .from("messages")
      .update({
        status: "failed",
        error_code: err instanceof ApiError ? err.code : "erro_no_envio",
        error_message: err instanceof ApiError ? err.message : "Não foi possível enviar.",
        external_id: m.external_id,
        // Recusa do próprio CRM: nada saiu. Outro erro não prova nada, e a régua para aqui.
        metadata: {
          ...metadata,
          [CHAVE_DA_FALHA_DE_ENVIO]: { natureza: "transitoria", ...(err instanceof ApiError ? { nao_chegou: true } : {}) },
        },
      })
      .eq("organization_id", org)
      .eq("id", m.id)
      .eq("status", "queued")
      .eq("updated_at", (travada as { updated_at: string }).updated_at);
    logger.warn("[mensagens-agendadas] a nova tentativa lançou", { message_id: m.id, tentativa: feitas + 1 });
    return resultado("retry", "tentativa_recusada", agora + (feitas + 1 >= MAX_NOVAS_TENTATIVAS ? 0 : ESPERA_DA_NOVA_TENTATIVA_MS));
  }

  if (status === "queued" && (await pararDeEsperarNaFila(admin, org, m.id))) {
    // A conexão caiu bem na hora: ninguém leva esta linha da fila com o anexo.
    return tratarFalhaDaAgendada(org, messageId, deps);
  }
  if (status === "failed") {
    // Falhou de novo. Relê: a próxima tentativa, ou o aviso, sai da linha como ficou.
    return tratarFalhaDaAgendada(org, messageId, deps);
  }
  if (status !== "queued") {
    // Saiu agora: a bolha vai para o fim do fio, onde o cliente a recebeu.
    await admin.from("messages").update({ sent_at: new Date(agora).toISOString() }).eq("organization_id", org).eq("id", m.id);
  }
  await registrarReenvioDoAgendamento(org, m);
  return resultado("ok", `nova_tentativa_${status}`);
}

export const agendadaNovaTentativaHandler: EventHandler = {
  key: CONSUMER_KEY,
  // Reenviar é falar com o cliente: numa organização parada, não.
  naOrgParada: "pula",
  events: ["message.failed"],
  handle: (row: EventRow) => {
    const p = (row.payload ?? {}) as { message_id?: unknown; sent_via?: unknown };
    const id = typeof p.message_id === "string" ? p.message_id : row.entity_id;
    // A maioria das falhas não é de agendamento: sai sem ir ao banco.
    if (!id || (typeof p.sent_via === "string" && p.sent_via !== "automation")) {
      return Promise.resolve(resultado("skipped", "nao_e_agendada"));
    }
    return tratarFalhaDaAgendada(row.organization_id, id);
  },
};
