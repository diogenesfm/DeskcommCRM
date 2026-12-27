/**
 * Preparar, encerrar e ler as sequências de follow-up (migration 9652).
 *
 * ⚠️ Usa o client service-role: quem chama já conferiu o papel e, quando é uma
 * pessoa, se ela pode ver a conversa. Toda consulta filtra `organization_id`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { MembroDosAvisos } from "@/lib/avisos-equipe/pendencias";
import { filtroSemConexoesPrivadas, idsDeConexoesPrivadas } from "@/lib/channels/acesso-ao-canal";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { lerHorarioComercial, RelogioComercial } from "@/lib/horario-comercial/horario";
import { dataIsoNoFuso } from "@/lib/propostas/data-no-fuso";
import type { DepsDaAuditoria, MensagemDaConversa } from "./auditoria";
import { clienteFalouPorUltimo } from "./baldes";
import type { ConfigDoFollowup } from "./config";
import { instanteNoFuso } from "./leitura";
import { lerPlaybookAtivo } from "./playbook";
import { chaveDoMembro, comNome, donosDaConversa, prazos } from "./sequencia";
import { escreverSequencia } from "./sequencia-ia";
import { SITUACOES_FINAIS, type Situacao } from "./vocabulario";

const MENSAGENS_LIDAS = 40;

export type RecusaDoPreparo =
  | "nao_encontrada"
  | "contato_fora"
  | "cliente_esperando"
  | "equipe_nao_falou"
  | "ja_encerrado"
  | "ja_preparado"
  | "fluxo_automatico"
  | "sem_textos"
  | "ia_sem_resposta"
  | "preco"
  | "link";

export const FRASE_DA_RECUSA: Record<RecusaDoPreparo, string> = {
  nao_encontrada: "Conversa não encontrada.",
  contato_fora: "Este contato está bloqueado, é pessoal ou é um grupo.",
  cliente_esperando: "O cliente escreveu por último. Responda antes de preparar o follow-up.",
  equipe_nao_falou: "A equipe ainda não falou com este contato.",
  ja_encerrado: "Este contato já tem venda, agendamento ou desfecho marcado.",
  ja_preparado: "Esta conversa já tem um follow-up preparado.",
  fluxo_automatico: "Este contato está em um fluxo automático de follow-up.",
  sem_textos: "Escreva os textos do follow-up na aba Configurar, ou ligue a escrita pela IA.",
  ia_sem_resposta: "A IA não devolveu as mensagens. Tente de novo.",
  preco: "A IA citou um preço que não está no playbook nem na conversa. Nada foi preparado. Tente de novo.",
  link: "A IA citou um link que não está no playbook nem na conversa. Nada foi preparado. Tente de novo.",
};

export type ResultadoDoPreparo =
  | { ok: true; id: string; mensagens: { ordem: number; vence_em: string; texto: string }[] }
  | { ok: false; motivo: RecusaDoPreparo };

/** O relógio do expediente da empresa, ou null quando ela não configurou. */
export async function relogioDaEmpresa(admin: SupabaseClient, org: string, tz: string): Promise<RelogioComercial | null> {
  const { data, error } = await admin.from("organizations").select("settings").eq("id", org).single();
  if (error) throw new Error(`empresa: ${error.message}`);
  const horario = lerHorarioComercial(data.settings);
  return horario ? new RelogioComercial(horario, tz) : null;
}

export async function encerrarFollowups(admin: SupabaseClient, org: string, conversa: string | null = null): Promise<number> {
  const { data, error } = await admin.rpc("fn_encerrar_followups", { p_org: org, p_conversa: conversa });
  if (error) throw new Error(`encerrar: ${error.message}`);
  return Number(data ?? 0);
}

export async function prepararSequencia(
  admin: SupabaseClient,
  cfg: ConfigDoFollowup,
  entrada: {
    conversationId: string;
    /** Quem clicou; null quando foi o "preparar sozinho". */
    userId: string | null;
    deps: () => DepsDaAuditoria;
    agora?: Date;
  },
): Promise<ResultadoDoPreparo> {
  const org = cfg.organization_id;
  const agora = (entrada.agora ?? new Date()).getTime();
  const nao = (motivo: RecusaDoPreparo): ResultadoDoPreparo => ({ ok: false, motivo });

  const { data: conversa, error } = await admin
    .from("conversations")
    .select("id, contact_id, is_group, last_inbound_at, last_outbound_at, contacts!inner(name, display_name, is_personal, is_blocked, is_anonymized)")
    .eq("organization_id", org)
    .eq("id", entrada.conversationId)
    .maybeSingle();
  if (error) throw new Error(`conversa: ${error.message}`);
  if (!conversa) return nao("nao_encontrada");
  const c = conversa as unknown as {
    contact_id: string;
    is_group: boolean;
    last_inbound_at: string | null;
    last_outbound_at: string | null;
    contacts: { name: string | null; display_name: string | null; is_personal: boolean; is_blocked: boolean; is_anonymized: boolean };
  };
  if (c.is_group || c.contacts.is_personal || c.contacts.is_blocked || c.contacts.is_anonymized) return nao("contato_fora");
  if (clienteFalouPorUltimo({ ...c, snooze_until: null })) return nao("cliente_esperando");
  if (!c.last_outbound_at) return nao("equipe_nao_falou");

  await encerrarFollowups(admin, org, entrada.conversationId);
  const [ativa, situacao, fluxo] = await Promise.all([
    admin.from("followup_sequencias").select("id").eq("organization_id", org).eq("conversation_id", entrada.conversationId).eq("status", "ativa").limit(1),
    admin.from("situacoes_dos_contatos").select("situacao").eq("organization_id", org).eq("contact_id", c.contact_id).limit(1),
    admin
      .from("followup_enrollments")
      .select("id")
      .eq("organization_id", org)
      .eq("contact_id", c.contact_id)
      .in("status", ["active", "waiting_reply", "paused_handoff"])
      .limit(1),
  ]);
  for (const r of [ativa, situacao, fluxo]) if (r.error) throw new Error(`preparo: ${r.error.message}`);
  if (ativa.data?.length) return nao("ja_preparado");
  if (fluxo.data?.length) return nao("fluxo_automatico");
  if (SITUACOES_FINAIS.has((situacao.data?.[0] as { situacao: Situacao } | undefined)?.situacao ?? "em_andamento")) return nao("ja_encerrado");

  let textos: string[];
  let horas = cfg.sequencia_horas;
  let versao: number | null = null;
  if (cfg.sequencia_com_ia) {
    const [playbook, lidas] = await Promise.all([
      lerPlaybookAtivo(admin, org),
      admin
        .from("messages")
        .select("id, direction, type, body, sent_via, sent_by_user_id, sent_at, created_at")
        .eq("organization_id", org)
        .eq("conversation_id", entrada.conversationId)
        .neq("type", "reaction")
        // O que foi apagado no WhatsApp não vai para a IA.
        .is("revoked_at", null)
        .order("created_at", { ascending: false })
        .limit(MENSAGENS_LIDAS),
    ]);
    if (lidas.error) throw new Error(`mensagens: ${lidas.error.message}`);
    const escrita = await escreverSequencia(entrada.deps(), {
      tenantId: org,
      playbook,
      mensagens: (lidas.data ?? []) as unknown as MensagemDaConversa[],
      horas,
      tz: cfg.tz,
    });
    if (!escrita.ok) {
      // Quem clicou vê o motivo e tenta de novo; a rotina guarda a recusa para não repetir a chamada de hora em hora.
      if (!entrada.userId) {
        const { error: erroDaRecusa } = await admin.from("followup_sequencias").insert({
          organization_id: org,
          conversation_id: entrada.conversationId,
          contact_id: c.contact_id,
          origem: "sozinho",
          escrita: "ia",
          status: "cancelada",
          motivo: "escrita_recusada",
          encerrada_em: new Date(agora).toISOString(),
        });
        if (erroDaRecusa) throw new Error(`recusa: ${erroDaRecusa.message}`);
      }
      return nao(escrita.motivo);
    }
    textos = escrita.textos;
    versao = playbook?.versao ?? null;
  } else {
    // Prazo sem texto escrito não vira mensagem vazia: fica de fora.
    const pares = horas.map((h, i) => ({ h, texto: cfg.sequencia_textos[i]?.trim() ?? "" })).filter((p) => p.texto);
    if (!pares.length) return nao("sem_textos");
    horas = pares.map((p) => p.h);
    textos = pares.map((p) => p.texto);
  }

  const nome = nomeDoContato({ name: c.contacts.name, display_name: c.contacts.display_name });
  const quando = prazos(Date.parse(c.last_outbound_at), horas, agora, await relogioDaEmpresa(admin, org, cfg.tz));

  const { data: criada, error: erroDaCriacao } = await admin
    .from("followup_sequencias")
    .insert({
      organization_id: org,
      conversation_id: entrada.conversationId,
      contact_id: c.contact_id,
      origem: entrada.userId ? "pessoa" : "sozinho",
      escrita: cfg.sequencia_com_ia ? "ia" : "textos",
      playbook_versao: versao,
      criada_por: entrada.userId,
    })
    .select("id")
    .single();
  // 23505: outra pessoa preparou a mesma conversa enquanto a IA escrevia.
  if (erroDaCriacao?.code === "23505") return nao("ja_preparado");
  if (erroDaCriacao || !criada) throw new Error(`sequencia: ${erroDaCriacao?.message ?? "sem id"}`);

  const mensagens = textos.map((texto, i) => ({
    ordem: i + 1,
    apos_horas: horas[i]!,
    vence_em: new Date(quando[i]!).toISOString(),
    texto: comNome(texto, nome),
  }));
  const { error: erroDasMensagens } = await admin
    .from("followup_sequencia_mensagens")
    .insert(mensagens.map((m) => ({ ...m, organization_id: org, sequencia_id: criada.id, contact_id: c.contact_id })));
  if (erroDasMensagens) {
    await admin.from("followup_sequencias").delete().eq("organization_id", org).eq("id", criada.id);
    // 23514: o contato foi anonimizado, bloqueado ou marcado como pessoal enquanto a IA escrevia.
    if (erroDasMensagens.code === "23514") return nao("contato_fora");
    throw new Error(`mensagens da sequencia: ${erroDasMensagens.message}`);
  }
  return { ok: true, id: criada.id as string, mensagens: mensagens.map(({ ordem, vence_em, texto }) => ({ ordem, vence_em, texto })) };
}

export interface MensagemDaSequencia {
  id: string;
  ordem: number;
  apos_horas: number;
  vence_em: string;
  texto: string;
  /** `enviando`: um envio reservou a mensagem; sem desfecho em 2 minutos, ela volta a poder ser enviada. */
  status: "pendente" | "enviando" | "enviada" | "pulada" | "cancelada";
}

export interface SequenciaAtiva {
  id: string;
  conversation_id: string;
  mensagens: MensagemDaSequencia[];
  /** A próxima a enviar. */
  proxima: MensagemDaSequencia;
}

/** As sequências ativas da empresa, por conversa. */
export async function lerSequenciasAtivas(admin: SupabaseClient, org: string): Promise<Map<string, SequenciaAtiva>> {
  const mapa = new Map<string, SequenciaAtiva>();
  const PAGINA = 200;
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await admin
      .from("followup_sequencias")
      .select("id, conversation_id, mensagens:followup_sequencia_mensagens(id, ordem, apos_horas, vence_em, texto, status)")
      .eq("organization_id", org)
      .eq("status", "ativa")
      .order("id")
      .range(de, de + PAGINA - 1);
    if (error) throw new Error(`sequencias: ${error.message}`);
    const linhas = (data ?? []) as unknown as Omit<SequenciaAtiva, "proxima">[];
    for (const s of linhas) {
      const mensagens = [...s.mensagens].sort((a, b) => a.ordem - b.ordem);
      const proxima = mensagens.find((m) => m.status === "pendente" || m.status === "enviando");
      if (proxima) mapa.set(s.conversation_id, { ...s, mensagens, proxima });
    }
    if (linhas.length < PAGINA) return mapa;
  }
}

/** Quantos follow-ups cada pessoa da equipe tem para enviar até o instante dado, por id de `equipe_avisos`. */
export async function followupsPorMembro(
  admin: SupabaseClient,
  org: string,
  equipe: MembroDosAvisos[],
  ate: number,
): Promise<Map<string, number>> {
  const total = new Map<string, number>();
  await encerrarFollowups(admin, org);
  const vencem = [...(await lerSequenciasAtivas(admin, org)).values()].filter((s) => Date.parse(s.proxima.vence_em) <= ate);
  for (let i = 0; i < vencem.length; i += 100) {
    const { data, error } = await admin
      .from("conversations")
      .select("id, assigned_to_user_id, assigned_to_user_name, channel_session_id")
      .eq("organization_id", org)
      .in("id", vencem.slice(i, i + 100).map((s) => s.conversation_id));
    if (error) throw new Error(`conversas do follow-up: ${error.message}`);
    for (const c of (data ?? []) as Parameters<typeof donosDaConversa>[0][]) {
      const donos = new Set(donosDaConversa(c, equipe).map((d) => d.chave));
      for (const m of equipe) if (donos.has(chaveDoMembro(m))) total.set(m.id, (total.get(m.id) ?? 0) + 1);
    }
  }
  return total;
}

/** O "preparar sozinho": no máximo tantos por dia em cada empresa. */
export const SOZINHO_POR_DIA = 20;
/** E tantos por rodada: cada um é uma chamada à IA. */
const SOZINHO_POR_RODADA = 5;

/**
 * Prepara o follow-up de quem recebeu orçamento e está em silêncio há mais que o
 * primeiro prazo. Uma vez por silêncio: quem já teve sequência desde a última
 * mensagem (enviada, cancelada ou recusada) não ganha outra. Conversa de conexão
 * privada fica de fora: nela, só quem tem acesso prepara, pelo botão.
 */
export async function prepararSozinho(
  admin: SupabaseClient,
  cfg: ConfigDoFollowup,
  deps: () => DepsDaAuditoria,
  agora: Date,
): Promise<{ preparados: number; falhas: number }> {
  const org = cfg.organization_id;
  const resultado = { preparados: 0, falhas: 0 };
  const relogio = await relogioDaEmpresa(admin, org, cfg.tz);
  if (relogio && !relogio.aberto(agora.getTime())) return resultado;

  const [ano, mes, dia] = dataIsoNoFuso(agora, cfg.tz).split("-").map(Number) as [number, number, number];
  const inicioDoDia = instanteNoFuso(ano, mes, dia, 0, 0, cfg.tz).toISOString();
  const { count, error: erroDaConta } = await admin
    .from("followup_sequencias")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org)
    .eq("origem", "sozinho")
    .gte("created_at", inicioDoDia);
  if (erroDaConta) throw new Error(`sozinho hoje: ${erroDaConta.message}`);
  let cabem = Math.min(SOZINHO_POR_RODADA, SOZINHO_POR_DIA - (count ?? 0));
  if (cabem <= 0) return resultado;

  const { data: orcamentos, error } = await admin
    .from("situacoes_dos_contatos")
    .select("contact_id")
    .eq("organization_id", org)
    .eq("situacao", "orcamento_enviado")
    .order("updated_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(`orcamentos: ${error.message}`);
  const contatos = (orcamentos ?? []).map((o) => o.contact_id as string);

  const silencio = new Date(agora.getTime() - (cfg.sequencia_horas[0] ?? 24) * 3_600_000).toISOString();
  const alcance = new Date(agora.getTime() - cfg.dias_para_sair * 86_400_000).toISOString();
  const semPrivadas = filtroSemConexoesPrivadas(await idsDeConexoesPrivadas(admin, org));
  for (let i = 0; i < contatos.length && cabem > 0; i += 100) {
    let busca = admin
      .from("conversations")
      .select("id, last_inbound_at, last_outbound_at")
      .eq("organization_id", org)
      .eq("is_group", false)
      .in("contact_id", contatos.slice(i, i + 100))
      .lte("last_outbound_at", silencio)
      .gte("last_outbound_at", alcance);
    if (semPrivadas) busca = busca.or(semPrivadas);
    const { data: conversas, error: erroDasConversas } = await busca.order("last_outbound_at", { ascending: false });
    if (erroDasConversas) throw new Error(`silencio: ${erroDasConversas.message}`);
    const caladas = ((conversas ?? []) as { id: string; last_inbound_at: string | null; last_outbound_at: string }[]).filter(
      (c) => !clienteFalouPorUltimo({ ...c, snooze_until: null }),
    );
    if (!caladas.length) continue;
    const { data: anteriores, error: erroDasAnteriores } = await admin
      .from("followup_sequencias")
      .select("conversation_id, created_at")
      .eq("organization_id", org)
      .in("conversation_id", caladas.map((c) => c.id));
    if (erroDasAnteriores) throw new Error(`anteriores: ${erroDasAnteriores.message}`);
    for (const c of caladas) {
      if (cabem <= 0) break;
      const ultimaDoCliente = c.last_inbound_at ? Date.parse(c.last_inbound_at) : 0;
      if ((anteriores ?? []).some((s) => s.conversation_id === c.id && Date.parse(s.created_at) >= ultimaDoCliente)) continue;
      cabem--;
      const r = await prepararSequencia(admin, cfg, { conversationId: c.id, userId: null, deps, agora });
      if (r.ok) resultado.preparados++;
      // Sem texto configurado, nenhuma outra conversa vai dar certo.
      else if (r.motivo === "sem_textos") return resultado;
      else if (r.motivo === "ia_sem_resposta" || r.motivo === "preco" || r.motivo === "link") resultado.falhas++;
    }
  }
  return resultado;
}
