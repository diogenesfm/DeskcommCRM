/**
 * A FILA do histórico da coexistência (`docs/specs/coexistencia-sincronizacao.md`).
 *
 * O histórico só pode ser pedido UMA vez por conexão: parte perdida não volta.
 * Por isso o webhook só GUARDA a parte em `webhook_events_log` (e responde 5xx se
 * não conseguir, para a Meta reenviar), e quem grava contato, conversa e mensagem
 * é o cron `historico-import`, no tempo dele.
 *
 * As linhas usam `event_type` próprio. O reprocessamento geral do arquivo de
 * webhooks não as toca: ele só olha canais que respondem antes de processar.
 *
 * Refazer uma parte é seguro: a mensagem já gravada é reconhecida pelo
 * `external_id`. `pendentes` guarda quais conversas faltam, para a próxima volta
 * não reler o que já entrou.
 *
 * Nenhum efeito de mensagem nova: `historico_importado` corta os gatilhos (0760),
 * e a conversa nasce pela RPC que não reabre nem distribui.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ehNumeroInternoDeAviso } from "@/lib/escalacao/numero-interno-de-aviso";
import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaDoAviso } from "@/lib/i18n/idioma-do-aviso";
import { logger } from "@/lib/logger";
import { buscaEmLotes } from "@/lib/supabase/em-lotes";

import { CHANNEL_PROVIDER_META } from "../capabilities";
import { encontrarContatoPorTelefoneComAnonimizacao } from "../contato-por-telefone";
import { canonicalPhoneBR } from "../phone-variants";
import { organizacoesOperantes } from "../historico/quedas";
import { lerParteDoHistorico, type ConversaDoHistorico, type MensagemDoHistorico } from "./historico-mapear";
import { idDaEntrega } from "./recusa-do-webhook";
import type { MetaWebhookSession } from "./session";
import { gravarEstadoDaSincronizacao } from "./sincronizacao-estado";
import { perguntarTitularesApagadosNoLote } from "./titular-apagado";
import type { HistoryEvent } from "./webhook";

export const EVENTO_DO_HISTORICO = "meta_historico";
export const EVENTO_DA_MIDIA_DO_HISTORICO = "meta_historico_midia";

const PARTES_POR_VOLTA = 20;
const MENSAGENS_POR_LOTE = 200;
const MIDIAS_POR_LOTE = 100;
const BYTES_DE_IDS_POR_CONSULTA = 4096;
export const TENTATIVAS_MAXIMAS = 10;
/**
 * O cron roda a cada minuto: só o número de tentativas mataria a parte numa queda
 * de dez minutos do banco. Ela só morre depois deste prazo também.
 */
export const PRAZO_ANTES_DE_DESISTIR_MS = 48 * 60 * 60_000;
/** O arquivo pode chegar antes da conversa dele: espera um dia antes de desistir. */
const ESPERA_DA_MIDIA_MS = 24 * 60 * 60_000;

/** Guarda a parte. `false` = não guardou, e quem chama deve responder 5xx. */
export async function guardarParteDoHistorico(
  admin: SupabaseClient,
  sessao: MetaWebhookSession,
  e: HistoryEvent,
): Promise<boolean> {
  const tipo = e.midia ? EVENTO_DA_MIDIA_DO_HISTORICO : EVENTO_DO_HISTORICO;
  const id = idDaEntrega(sessao.organizationId, `${tipo}:${sessao.id}`, JSON.stringify(e.valor));
  const { error } = await admin.from("webhook_events_log").insert({
    id,
    organization_id: sessao.organizationId,
    channel_session_id: sessao.id,
    provider: CHANNEL_PROVIDER_META,
    webhook_path_token: "historico",
    http_method: "POST",
    headers: {},
    raw_body: null,
    payload_parsed: { valor: e.valor } as never,
    valid_signature: true,
    event_type: tipo,
    external_id: null,
    status: "received",
    attempts: 0,
  });
  if (!error) return true;
  let falha = error.message;
  if (error.code === "23505") {
    // Parte idêntica. Se a primeira ainda espera, é só reenvio. Se já foi
    // encerrada, volta à fila: pode ser outra conexão do mesmo número, e a
    // encerrada pode não ter entrado. O que já entrou é reconhecido pelo id.
    const { error: erroDaVolta } = await admin
      .from("webhook_events_log")
      .update({
        status: "received",
        attempts: 0,
        payload_parsed: { valor: e.valor } as never,
        received_at: new Date().toISOString(),
        processed_at: null,
        archived_at: null,
        error_message: null,
      })
      .eq("id", id)
      .neq("status", "received");
    if (!erroDaVolta) return true;
    falha = erroDaVolta.message;
  }
  logger.error("[meta.historico] não consegui guardar a parte", {
    channel_session_id: sessao.id,
    detail: falha.slice(0, 160),
  });
  return false;
}

interface LinhaDaFila {
  id: string;
  organization_id: string;
  channel_session_id: string | null;
  payload_parsed: { valor?: Record<string, unknown>; pendentes?: number[] } | null;
  attempts: number;
  received_at: string;
}

export interface ResultadoDaFila {
  partes: number;
  mensagens: number;
  adiadas: number;
  mortas: number;
}

interface Contexto {
  admin: SupabaseClient;
  orgId: string;
  sessionId: string;
  semTempo: () => boolean;
}

/** O que esta volta mudou em cada canal, gravado UMA vez no fim (ver `gravarAndamento`). */
interface Andamento {
  orgId: string;
  mensagens: number;
  progresso: number | null;
  recusado: boolean;
  fechouParte: boolean;
}

class SemTempo extends Error {}

function detalhe(err: unknown): string {
  if (err instanceof Error) return err.message;
  const m = (err as { message?: unknown } | null)?.message;
  return typeof m === "string" ? m : "desconhecido";
}

export async function esvaziarFilaDoHistorico(
  admin: SupabaseClient,
  opcoes: { prazo: number; relogio?: () => number },
): Promise<ResultadoDaFila> {
  const relogio = opcoes.relogio ?? Date.now;
  const semTempo = () => relogio() >= opcoes.prazo;
  const total: ResultadoDaFila = { partes: 0, mensagens: 0, adiadas: 0, mortas: 0 };
  // O arquivo não tem FK para `organizations`: o filtro vai por lista.
  const orgs = await organizacoesOperantes(admin);
  if (orgs.length === 0) return total;
  const andamentos = new Map<string, Andamento>();
  try {
    await percorrerFila(admin, orgs, semTempo, relogio, total, andamentos);
  } finally {
    await gravarAndamento(admin, andamentos, relogio);
  }
  return total;
}

async function percorrerFila(
  admin: SupabaseClient,
  orgs: string[],
  semTempo: () => boolean,
  relogio: () => number,
  total: ResultadoDaFila,
  andamentos: Map<string, Andamento>,
): Promise<void> {
  // As conversas antes dos arquivos: arquivo sem a mensagem dele só espera.
  for (const tipo of [EVENTO_DO_HISTORICO, EVENTO_DA_MIDIA_DO_HISTORICO]) {
    const tocadas = new Set<string>();
    while (tocadas.size < PARTES_POR_VOLTA && !semTempo()) {
      // Uma parte por consulta: cada uma pode ter megabytes. Quem falhou menos
      // vem antes, para uma parte ruim não segurar as outras.
      let consulta = admin
        .from("webhook_events_log")
        .select("id, organization_id, channel_session_id, payload_parsed, attempts, received_at")
        .eq("provider", CHANNEL_PROVIDER_META)
        .eq("event_type", tipo)
        .eq("status", "received")
        .in("organization_id", orgs);
      if (tocadas.size > 0) consulta = consulta.not("id", "in", `(${[...tocadas].join(",")})`);
      const { data, error } = await consulta
        .order("attempts", { ascending: true })
        .order("received_at", { ascending: true })
        .limit(1);
      if (error) throw new Error(`fila_do_historico: ${error.message}`);
      const linha = (data as unknown as LinhaDaFila[] | null)?.[0];
      if (!linha) break;
      tocadas.add(linha.id);
      await processarLinha(admin, linha, tipo, semTempo, relogio, total, andamentos);
    }
  }
}

async function processarLinha(
  admin: SupabaseClient,
  linha: LinhaDaFila,
  tipo: string,
  semTempo: () => boolean,
  relogio: () => number,
  total: ResultadoDaFila,
  andamentos: Map<string, Andamento>,
): Promise<void> {
  // Duas chamadas do cron podem se sobrepor: só quem trocar `attempts` segue.
  const { data: minha, error: erroDaPosse } = await admin
    .from("webhook_events_log")
    .update({ attempts: linha.attempts + 1 })
    .eq("id", linha.id)
    .eq("status", "received")
    .eq("attempts", linha.attempts)
    .select("id");
  if (erroDaPosse || (minha ?? []).length === 0) return;

  const fechar = async (campos: Record<string, unknown>) => {
    const { error } = await admin
      .from("webhook_events_log")
      .update(campos as never)
      .eq("id", linha.id);
    if (error) throw new Error(`fila_do_historico_fechar: ${error.message}`);
  };
  // Parte encerrada não guarda a conversa de ninguém: o conteúdo já está em `messages`.
  const encerrar = (status: "processed" | "dead", motivo: string | null) =>
    fechar({
      status,
      payload_parsed: null,
      error_message: motivo,
      processed_at: new Date(relogio()).toISOString(),
    });

  const valor = linha.payload_parsed?.valor;
  if (!valor || !linha.channel_session_id) {
    await encerrar("dead", "parte_sem_conteudo");
    total.mortas += 1;
    await avisarParteMorta(admin, linha.organization_id);
    return;
  }
  const { data: canal, error: erroDoCanal } = await admin
    .from("channel_sessions")
    .select("id, archived_at")
    .eq("id", linha.channel_session_id)
    .eq("organization_id", linha.organization_id)
    .maybeSingle();
  if (!erroDoCanal && (!canal || canal.archived_at)) {
    await encerrar("processed", "canal_excluido");
    return;
  }

  const ctx: Contexto = {
    admin,
    orgId: linha.organization_id,
    sessionId: linha.channel_session_id,
    semTempo,
  };
  const parte = lerParteDoHistorico(valor);

  if (tipo === EVENTO_DA_MIDIA_DO_HISTORICO) {
    const faltou = await gravarMidias(ctx, parte.midias).catch((err) => {
      logger.warn("[meta.historico] arquivos da parte não entraram", { id: linha.id, detail: detalhe(err) });
      return true;
    });
    const velha = relogio() - Date.parse(linha.received_at) > ESPERA_DA_MIDIA_MS;
    if (!faltou || velha) {
      await encerrar("processed", faltou ? "mensagem_do_arquivo_nao_veio" : null);
      total.partes += 1;
    } else {
      total.adiadas += 1;
    }
    return;
  }

  let gravadas = 0;
  let motivo: string | null = null;
  const antes = linha.payload_parsed?.pendentes ?? parte.conversas.map((_, i) => i);
  const pendentes = new Set(antes);
  try {
    // Uma pergunta para a parte inteira; na dúvida, nada entra (LGPD).
    const telefones = antes.map((i) => parte.conversas[i]?.telefone).filter((x): x is string => Boolean(x));
    const apagados = await perguntarTitularesApagadosNoLote(admin, ctx.orgId, telefones.map((x) => `+${x}`));
    if (apagados.erro) throw new Error(`titular_apagado: ${apagados.erro}`);

    for (const i of antes) {
      if (semTempo()) throw new SemTempo();
      const conversa = parte.conversas[i];
      if (conversa && !apagados.apagados.has(canonicalPhoneBR(`+${conversa.telefone}`))) {
        try {
          await gravarConversa(ctx, conversa, (n) => {
            gravadas += n;
          });
        } catch (err) {
          if (err instanceof SemTempo) throw err;
          // Uma conversa que falha não segura as outras desta parte.
          motivo = detalhe(err).slice(0, 300);
          continue;
        }
      }
      pendentes.delete(i);
    }
  } catch (err) {
    if (!(err instanceof SemTempo)) motivo = detalhe(err).slice(0, 300);
  }
  total.mensagens += gravadas;

  const terminou = pendentes.size === 0;
  const morreu =
    !terminou &&
    motivo !== null &&
    linha.attempts + 1 >= TENTATIVAS_MAXIMAS &&
    relogio() - Date.parse(linha.received_at) > PRAZO_ANTES_DE_DESISTIR_MS;
  if (terminou) {
    await encerrar("processed", null);
    total.partes += 1;
  } else if (morreu) {
    // O conteúdo FICA: é a única cópia do que não entrou, e a retenção o apaga depois.
    await fechar({ status: "dead", error_message: motivo, payload_parsed: { valor, pendentes: [...pendentes] } });
    total.mortas += 1;
    await avisarParteMorta(admin, ctx.orgId);
  } else {
    await fechar({
      payload_parsed: { valor, pendentes: [...pendentes] },
      error_message: motivo,
      // Só faltou tempo: isso não é tentativa que falhou.
      attempts: motivo === null ? linha.attempts : linha.attempts + 1,
    });
    total.adiadas += 1;
  }

  const a = andamentos.get(ctx.sessionId);
  andamentos.set(ctx.sessionId, {
    orgId: ctx.orgId,
    mensagens: (a?.mensagens ?? 0) + gravadas,
    progresso: Math.max(a?.progresso ?? 0, parte.progresso ?? 0),
    recusado: Boolean(a?.recusado) || parte.recusado,
    fechouParte: Boolean(a?.fechouParte) || terminou || morreu,
  });
}

/**
 * Uma escrita por canal e por volta, e não por parte: mudar a linha do canal faz o
 * banco revisar todas as conversas dele (`fn_reply_channel_revision`), e as
 * sugestões de resposta abertas perdem a validade.
 */
async function gravarAndamento(
  admin: SupabaseClient,
  andamentos: Map<string, Andamento>,
  relogio: () => number,
): Promise<void> {
  const agora = new Date(relogio()).toISOString();
  for (const [sessionId, a] of andamentos) {
    const concluiu = a.fechouParte && (await historicoConcluido({ admin, orgId: a.orgId, sessionId }, a.progresso));
    await gravarEstadoDaSincronizacao(
      { organizationId: a.orgId, channelSessionId: sessionId },
      {
        progresso: a.progresso,
        somarMensagens: a.mensagens,
        campos: {
          ultimo_em: agora,
          ...(a.recusado ? { historico_recusado_em: agora } : {}),
          ...(concluiu ? { historico_concluido_em: agora } : {}),
        },
      },
    );
  }
}

/** A Meta disse 100% (nesta parte ou numa anterior) e a fila do canal esvaziou. */
async function historicoConcluido(ctx: Omit<Contexto, "semTempo">, progresso: number | null): Promise<boolean> {
  if (progresso !== 100) {
    const { data } = await ctx.admin
      .from("channel_sessions")
      .select("metadata")
      .eq("id", ctx.sessionId)
      .eq("organization_id", ctx.orgId)
      .maybeSingle();
    const meta = data?.metadata as { meta_sincronizacao?: { progresso?: number } } | null;
    if (meta?.meta_sincronizacao?.progresso !== 100) return false;
  }
  const { data, error } = await ctx.admin
    .from("webhook_events_log")
    .select("id")
    .eq("organization_id", ctx.orgId)
    .eq("channel_session_id", ctx.sessionId)
    .eq("event_type", EVENTO_DO_HISTORICO)
    .eq("status", "received")
    .limit(1);
  return !error && (data ?? []).length === 0;
}

async function gravarConversa(
  ctx: Contexto,
  conversa: ConversaDoHistorico,
  contar: (n: number) => void,
): Promise<void> {
  const { admin, orgId } = ctx;
  const telefone = `+${conversa.telefone}`;
  if (await ehNumeroInternoDeAviso(admin, orgId, { kind: "phone", phone: telefone, lid: null })) return;
  const existente = await encontrarContatoPorTelefoneComAnonimizacao(admin, orgId, conversa.telefone);
  if (existente?.is_anonymized) return;

  const { data: contactId, error: erroContato } = await admin.rpc("fn_upsert_wa_contact" as never, {
    p_org: orgId,
    p_kind: "phone",
    p_phone: canonicalPhoneBR(existente?.phone_number ?? telefone),
    p_lid: null,
    p_chat_id: conversa.telefone,
    p_notify: null,
  } as never);
  if (erroContato || !contactId) throw new Error(`contato: ${erroContato?.message ?? "sem id"}`);

  const ultima = conversa.mensagens.reduce((a, m) => (m.sentAt > a ? m.sentAt : a), "");
  const { data: conversationId, error: erroConversa } = await admin.rpc(
    "fn_upsert_wa_conversation_importada" as never,
    { p_org: orgId, p_contact: contactId, p_session: ctx.sessionId, p_last_message_at: ultima } as never,
  );
  if (erroConversa || !conversationId) throw new Error(`conversa: ${erroConversa?.message ?? "sem id"}`);

  for (let i = 0; i < conversa.mensagens.length; i += MENSAGENS_POR_LOTE) {
    if (ctx.semTempo()) throw new SemTempo();
    contar(
      await gravarMensagens(
        ctx,
        { contactId: contactId as string, conversationId: conversationId as string },
        conversa.mensagens.slice(i, i + MENSAGENS_POR_LOTE),
      ),
    );
  }
}

async function gravarMensagens(
  ctx: Contexto,
  alvo: { contactId: string; conversationId: string },
  mensagens: MensagemDoHistorico[],
): Promise<number> {
  const { admin, orgId } = ctx;
  const { data: achadas, error: erroDaConsulta } = await buscaEmLotes(
    [...new Set(mensagens.map((m) => m.externalId))],
    (lote) => admin.from("messages").select("external_id").eq("organization_id", orgId).in("external_id", lote),
    { bytesPorLote: BYTES_DE_IDS_POR_CONSULTA },
  );
  if (erroDaConsulta) throw new Error(`mensagens_consulta: ${erroDaConsulta.message}`);
  const vistos = new Set((achadas as { external_id: string | null }[]).map((m) => m.external_id));

  const linhas: Record<string, unknown>[] = [];
  for (const m of mensagens) {
    if (vistos.has(m.externalId)) continue;
    vistos.add(m.externalId);
    linhas.push({
      organization_id: orgId,
      conversation_id: alvo.conversationId,
      channel_session_id: ctx.sessionId,
      contact_id: alvo.contactId,
      external_id: m.externalId,
      direction: m.saida ? "outbound" : "inbound",
      type: m.type,
      body: m.body,
      sent_at: m.sentAt,
      status: m.status,
      sent_via: "external_device",
      media_url: m.media ? `meta-media:${m.media.id}` : null,
      media_mime: m.media?.mime ?? null,
      metadata: { ...m.metadata, historico_importado: "true" },
    });
  }
  if (linhas.length === 0) return 0;

  const gravadas: { id: string; media_url: string | null }[] = [];
  const { data, error } = await admin.from("messages").insert(linhas as never).select("id, media_url");
  if (!error) {
    gravadas.push(...((data ?? []) as typeof gravadas));
  } else if (error.code === "23505") {
    // O webhook ao vivo gravou uma delas no meio do caminho: uma a uma.
    for (const linha of linhas) {
      const r = await admin.from("messages").insert(linha as never).select("id, media_url").maybeSingle();
      if (!r.error && r.data) gravadas.push(r.data as (typeof gravadas)[number]);
      else if (r.error && r.error.code !== "23505") throw new Error(`mensagem: ${r.error.message}`);
    }
  } else {
    throw new Error(`mensagens: ${error.message}`);
  }
  for (const g of gravadas) {
    if (g.media_url) await pedirOArquivo(ctx, g.id, alvo.conversationId);
  }
  return gravadas.length;
}

/** `true` = faltou a mensagem de algum arquivo: a entrega espera. */
async function gravarMidias(ctx: Contexto, midias: MensagemDoHistorico[]): Promise<boolean> {
  let faltou = false;
  for (let i = 0; i < midias.length; i += MIDIAS_POR_LOTE) {
    const lote = midias.slice(i, i + MIDIAS_POR_LOTE);
    const { data, error } = await buscaEmLotes(
      lote.map((m) => m.externalId),
      (ids) =>
        ctx.admin
          .from("messages")
          .select("id, external_id, conversation_id, body, media_url, media_storage_path, metadata")
          .eq("organization_id", ctx.orgId)
          .in("external_id", ids),
      { bytesPorLote: BYTES_DE_IDS_POR_CONSULTA },
    );
    if (error) throw new Error(`midias_consulta: ${error.message}`);
    const porId = new Map(
      (
        data as {
          id: string;
          external_id: string;
          conversation_id: string;
          body: string | null;
          media_url: string | null;
          media_storage_path: string | null;
          metadata: Record<string, unknown> | null;
        }[]
      ).map((m) => [m.external_id, m]),
    );
    for (const m of lote) {
      const linha = porId.get(m.externalId);
      if (!linha) {
        faltou = true;
        continue;
      }
      if (ctx.semTempo()) return true;
      if (linha.media_url || linha.media_storage_path || linha.metadata?.historico_importado !== "true") continue;
      const { media_status: _status, raw_type: _tipo, ...resto } = linha.metadata;
      const { error: erro } = await ctx.admin
        .from("messages")
        .update({
          type: m.type,
          body: linha.body ?? m.body,
          media_url: `meta-media:${m.media!.id}`,
          media_mime: m.media!.mime,
          metadata: { ...resto, ...m.metadata },
        } as never)
        .eq("id", linha.id)
        .eq("organization_id", ctx.orgId);
      if (erro) throw new Error(`midia: ${erro.message}`);
      await pedirOArquivo(ctx, linha.id, linha.conversation_id);
    }
  }
  return faltou;
}

async function pedirOArquivo(ctx: Contexto, messageId: string, conversationId: string): Promise<void> {
  const { error } = await ctx.admin.rpc("emit_event" as never, {
    p_event_type: "media.persist_requested",
    p_entity_kind: "message",
    p_entity_id: messageId,
    p_payload: { message_id: messageId, conversation_id: conversationId },
    p_metadata: { source: "historico_importado" },
    p_organization_id: ctx.orgId,
  } as never);
  if (error) logger.warn("[meta.historico] pedido do arquivo não saiu", { id: messageId, detail: error.message });
}

async function avisarParteMorta(admin: SupabaseClient, orgId: string): Promise<void> {
  const idioma = await idiomaDoAviso(admin, orgId);
  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: orgId,
    kind: "other",
    severity: "warn",
    title: traduzir("Parte do histórico do WhatsApp não entrou no CRM", idioma),
    body: traduzir(
      "O CRM tentou várias vezes gravar uma parte das conversas antigas enviadas pela Meta e não conseguiu. As mensagens novas continuam chegando normalmente.",
      idioma,
    ),
    ref_kind: null,
    ref_id: null,
  });
  if (error && error.code !== "23505") {
    logger.warn("[meta.historico] a Central não recebeu o aviso", { detail: error.message.slice(0, 160) });
  }
}
