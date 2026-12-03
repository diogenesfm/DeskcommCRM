/**
 * Etiquetas do WhatsApp Business → etiquetas da conversa no CRM.
 *
 * ─── Só o que veio do WhatsApp é trocado ────────────────────────────────────
 *
 * `conversations.tags` mistura etiquetas da equipe (criadas no CRM) com as do
 * celular. `conversations.etiquetas_do_whatsapp` guarda as do celular na última
 * leitura; a troca é `tags − antigas_do_whatsapp + novas_do_whatsapp`. Assim uma
 * etiqueta tirada no celular sai do CRM, e a etiqueta que a equipe criou no CRM
 * nunca é apagada pela sincronização. Comparação sem diferenciar maiúsculas,
 * como o vocabulário de etiquetas do CRM (`fn_tags_normalizar`).
 *
 * O caminho é só de ida (celular → CRM): etiqueta criada no CRM não vai para o
 * celular, para as etiquetas internas da equipe não aparecerem no WhatsApp.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { phoneLookupVariants } from "@/lib/channels/phone-variants";

/** Etiqueta do CRM: o mesmo limite de tamanho das telas de etiqueta. */
const TAMANHO_MAXIMO = 60;

/**
 * O tipo do chat pelo sufixo (a mesma regra de `parseChatId` em
 * `lib/waha/ingest.ts`, repetida aqui para o webhook não importar o próprio ingest).
 */
export function tipoDoChat(chatId: string): { kind: "group" | "lid" | "phone" | "unknown"; valor: string | null } {
  const base = chatId.split("@")[0] ?? "";
  if (chatId.endsWith("@g.us")) return { kind: "group", valor: chatId };
  if (chatId.endsWith("@lid")) return base ? { kind: "lid", valor: base } : { kind: "unknown", valor: null };
  if (chatId.endsWith("@c.us") || chatId.endsWith("@s.whatsapp.net")) {
    const digitos = base.split(":")[0]!.replace(/^\+/, "");
    return /^\d{8,15}$/.test(digitos) ? { kind: "phone", valor: `+${digitos}` } : { kind: "unknown", valor: null };
  }
  return { kind: "unknown", valor: null };
}

function chave(tag: string): string {
  return tag.trim().toLowerCase();
}

function limpar(nomes: readonly string[]): string[] {
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const bruto of nomes) {
    const nome = bruto.trim().slice(0, TAMANHO_MAXIMO);
    if (!nome || vistos.has(chave(nome))) continue;
    vistos.add(chave(nome));
    saida.push(nome);
  }
  return saida;
}

/**
 * As novas `tags` da conversa: tira as que vieram do WhatsApp na leitura anterior
 * e põe as de agora, sem duplicar e sem tocar nas etiquetas criadas no CRM.
 * Função pura (testada à parte).
 */
export function mesclarEtiquetas(
  tagsAtuais: readonly string[],
  doWhatsappAntes: readonly string[],
  doWhatsappAgora: readonly string[],
): { tags: string[]; doWhatsapp: string[] } {
  const agora = limpar(doWhatsappAgora);
  const antes = new Set(doWhatsappAntes.map(chave));
  const ficam = tagsAtuais.filter((t) => !antes.has(chave(t)));
  return { tags: limpar([...ficam, ...agora]), doWhatsapp: agora };
}

export interface AlvoDoChat {
  organizationId: string;
  channelSessionId: string;
  chatId: string;
}

/**
 * A conversa do CRM que corresponde ao chat do WhatsApp neste número, ou `null`
 * quando o CRM ainda não tem a conversa (a sincronização não cria conversa por
 * causa de etiqueta: quem cria é a mensagem ou a importação do histórico).
 */
export async function conversaDoChat(admin: SupabaseClient, alvo: AlvoDoChat): Promise<string | null> {
  const id = tipoDoChat(alvo.chatId);
  if (id.kind === "group") {
    const { data, error } = await admin
      .from("conversations")
      .select("id")
      .eq("organization_id", alvo.organizationId)
      .eq("channel_session_id", alvo.channelSessionId)
      .eq("group_chat_id", alvo.chatId)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`conversa_do_grupo: ${error.message}`);
    return (data as { id: string } | null)?.id ?? null;
  }
  let contatos: string[] = [];
  if (id.kind === "lid" && id.valor) {
    const { data, error } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", alvo.organizationId)
      .eq("wa_lid", id.valor)
      .limit(5);
    if (error) throw new Error(`contato_do_lid: ${error.message}`);
    contatos = ((data ?? []) as Array<{ id: string }>).map((c) => c.id);
  } else if (id.kind === "phone" && id.valor) {
    const { data, error } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", alvo.organizationId)
      .in("phone_number", phoneLookupVariants(id.valor))
      .limit(5);
    if (error) throw new Error(`contato_do_telefone: ${error.message}`);
    contatos = ((data ?? []) as Array<{ id: string }>).map((c) => c.id);
  }
  if (contatos.length === 0) return null;
  const { data, error } = await admin
    .from("conversations")
    .select("id")
    .eq("organization_id", alvo.organizationId)
    .eq("channel_session_id", alvo.channelSessionId)
    .in("contact_id", contatos)
    .is("group_chat_id", null)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`conversa_do_contato: ${error.message}`);
  return (data as { id: string } | null)?.id ?? null;
}

/**
 * Grava as etiquetas do WhatsApp na conversa. Devolve `true` quando algo mudou.
 * Só escreve quando muda: o evento do WhatsApp chega repetido.
 */
export async function aplicarEtiquetasNaConversa(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
  nomesDoWhatsapp: readonly string[],
): Promise<boolean> {
  const { data, error } = await admin
    .from("conversations")
    .select("tags, etiquetas_do_whatsapp")
    .eq("id", conversationId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`etiquetas_leitura: ${error.message}`);
  if (!data) return false;
  const linha = data as { tags: string[] | null; etiquetas_do_whatsapp: string[] | null };
  const atuais = linha.tags ?? [];
  const antes = linha.etiquetas_do_whatsapp ?? [];
  const { tags, doWhatsapp } = mesclarEtiquetas(atuais, antes, nomesDoWhatsapp);
  const igual = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((x, i) => x === b[i]);
  if (igual(tags, atuais) && igual(doWhatsapp, antes)) return false;
  const { error: erroDeEscrita } = await admin
    .from("conversations")
    .update({ tags, etiquetas_do_whatsapp: doWhatsapp } as never)
    .eq("id", conversationId)
    .eq("organization_id", organizationId);
  if (erroDeEscrita) throw new Error(`etiquetas_escrita: ${erroDeEscrita.message}`);
  return true;
}

/** O pedaço do cliente WAHA que a sincronização usa (dublê nos testes). */
export interface CanalDeEtiquetas {
  listarEtiquetas(session: string): Promise<Array<{ id: string; nome: string }>>;
  etiquetasDoChat(session: string, chatId: string): Promise<Array<{ id: string; nome: string }>>;
  chatsDaEtiqueta(session: string, labelId: string): Promise<string[]>;
}

export interface SessaoDoCanal {
  organizationId: string;
  channelSessionId: string;
  nomeNoCanal: string;
}

/** Uma conversa: lê as etiquetas do chat e grava. */
export async function sincronizarEtiquetasDoChat(
  admin: SupabaseClient,
  canal: CanalDeEtiquetas,
  sessao: SessaoDoCanal,
  chatId: string,
  conversationId: string,
): Promise<boolean> {
  const etiquetas = await canal.etiquetasDoChat(sessao.nomeNoCanal, chatId);
  return aplicarEtiquetasNaConversa(admin, sessao.organizationId, conversationId, etiquetas.map((e) => e.nome));
}

export interface ResumoDasEtiquetas {
  etiquetas: number;
  chats: number;
  conversasAtualizadas: number;
  chatsSemConversa: number;
}

/**
 * O número inteiro: para cada etiqueta, os chats que a têm; depois grava por
 * conversa. Conversas do número que tinham etiqueta do WhatsApp e não aparecem
 * mais em nenhuma etiqueta ficam sem as do WhatsApp (a etiqueta foi tirada).
 */
export async function sincronizarEtiquetasDoNumero(
  admin: SupabaseClient,
  canal: CanalDeEtiquetas,
  sessao: SessaoDoCanal,
): Promise<ResumoDasEtiquetas> {
  const etiquetas = await canal.listarEtiquetas(sessao.nomeNoCanal);
  const porChat = new Map<string, string[]>();
  for (const etiqueta of etiquetas) {
    const chats = await canal.chatsDaEtiqueta(sessao.nomeNoCanal, etiqueta.id);
    for (const chatId of chats) {
      const lista = porChat.get(chatId) ?? [];
      lista.push(etiqueta.nome);
      porChat.set(chatId, lista);
    }
  }
  const resumo: ResumoDasEtiquetas = { etiquetas: etiquetas.length, chats: porChat.size, conversasAtualizadas: 0, chatsSemConversa: 0 };
  const tocadas = new Set<string>();
  for (const [chatId, nomes] of porChat) {
    const conversa = await conversaDoChat(admin, { ...sessao, chatId });
    if (!conversa) {
      resumo.chatsSemConversa += 1;
      continue;
    }
    tocadas.add(conversa);
    if (await aplicarEtiquetasNaConversa(admin, sessao.organizationId, conversa, nomes)) {
      resumo.conversasAtualizadas += 1;
    }
  }
  // Quem tinha etiqueta do WhatsApp e não tem mais nenhuma.
  const { data, error } = await admin
    .from("conversations")
    .select("id")
    .eq("organization_id", sessao.organizationId)
    .eq("channel_session_id", sessao.channelSessionId)
    .neq("etiquetas_do_whatsapp", "{}")
    .limit(5000);
  if (error) throw new Error(`etiquetas_antigas: ${error.message}`);
  for (const { id } of (data ?? []) as Array<{ id: string }>) {
    if (tocadas.has(id)) continue;
    if (await aplicarEtiquetasNaConversa(admin, sessao.organizationId, id, [])) {
      resumo.conversasAtualizadas += 1;
    }
  }
  return resumo;
}
