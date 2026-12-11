/**
 * Sincronizar UMA conversa com o WhatsApp conectado por QR code (migration 9629).
 *
 * Faz duas coisas, nesta ordem:
 *   1. Etiquetas: relê as etiquetas do chat no WhatsApp Business e troca as que
 *      vieram de lá (`./etiquetas.ts`). Etiqueta criada no CRM fica.
 *   2. Mensagens antigas (só conversa 1:1): cria uma importação do histórico SÓ
 *      deste chat (`importacoes_de_historico.chat_id`), 365 dias, e anda as
 *      rodadas aqui mesmo até o prazo. O que sobrar o cron termina. Mensagem que
 *      já existe é reconhecida pelo `external_id` e não entra de novo.
 *
 * Lida e não lida NÃO vêm do celular: o servidor do canal (engine NOWEB) apaga
 * `unreadCount` de toda resposta da API (medido na 2026.7.2). O caminho que
 * existe é o contrário — o CRM marca no celular (`marcarLidaNoCelular`).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { enderecoDaUltimaRecebida } from "@/lib/channels/endereco-da-ultima-recebida";
import { lerSessaoDoHistorico } from "@/lib/channels/historico/previa";
import { rodarUmaRodada } from "@/lib/channels/historico/rodada";
import { logger } from "@/lib/logger";
import { getWahaClient } from "@/lib/waha/client";
import { marcarConversaComoLida, resolveWahaChatId } from "@/lib/waha/send";

import { sincronizarEtiquetasDoChat, sincronizarEtiquetasDoNumero, type ResumoDasEtiquetas } from "./etiquetas";

const TETO_DA_CONVERSA = { conversas: 1, mensagens: 300, chamadas: 20 };

export type ResultadoDasMensagens =
  | { status: "concluida" | "rodando" | "erro"; gravadas: number }
  | { status: "acervo_desligado" | "grupo" | "ocupado" };

export type ResultadoDaSincronizacao =
  | { ok: true; etiquetas: "ok" | "falhou"; mensagens: ResultadoDasMensagens }
  | { ok: false; motivo: "canal_sem_suporte" | "canal_indisponivel" | "sem_endereco" | "falha_ao_iniciar" };

interface ConversaParaSincronizar {
  id: string;
  contact_id: string;
  is_group: boolean;
  group_chat_id: string | null;
  channel_session_id: string;
}

interface Destino {
  nomeNoCanal: string;
  guardarHistorico: boolean;
  chatId: string;
}

/** O chat da conversa no canal por QR, ou o motivo de não haver. */
async function destinoDaConversa(
  admin: SupabaseClient,
  orgId: string,
  conversa: ConversaParaSincronizar,
): Promise<Destino | { motivo: "canal_sem_suporte" | "canal_indisponivel" | "sem_endereco" }> {
  const [{ data: canalLido }, { data: contato }] = await Promise.all([
    admin
      .from("channel_sessions")
      .select("provider, archived_at")
      .eq("id", conversa.channel_session_id)
      .eq("organization_id", orgId)
      .maybeSingle(),
    admin
      .from("contacts")
      .select("phone_number, wa_identity, wa_lid")
      .eq("id", conversa.contact_id)
      .eq("organization_id", orgId)
      .maybeSingle(),
  ]);
  const canal = canalLido as { provider: string; archived_at: string | null } | null;
  if (!canal || canal.archived_at || canal.provider !== "waha") return { motivo: "canal_sem_suporte" };
  const sessao = await lerSessaoDoHistorico(admin, orgId, conversa.channel_session_id);
  if (!sessao?.nomeNoCanal || !getWahaClient()) return { motivo: "canal_indisponivel" };
  const ultimoRecebidoChatId = await enderecoDaUltimaRecebida(admin, {
    provider: canal.provider,
    isGroup: conversa.is_group,
    organizationId: orgId,
    conversationId: conversa.id,
    contactId: conversa.contact_id,
  });
  const c = contato as { phone_number: string | null; wa_identity: string | null; wa_lid: string | null } | null;
  const chatId = resolveWahaChatId({
    isGroup: conversa.is_group,
    groupChatId: conversa.group_chat_id,
    phoneNumber: c?.phone_number,
    waIdentity: c?.wa_identity,
    waLid: c?.wa_lid,
    ultimoRecebidoChatId,
  });
  if (!chatId) return { motivo: "sem_endereco" };
  return { nomeNoCanal: sessao.nomeNoCanal, guardarHistorico: sessao.guardarHistorico, chatId };
}

export async function sincronizarConversaComWhatsapp(
  admin: SupabaseClient,
  args: { orgId: string; userId: string; conversa: ConversaParaSincronizar; prazoMs: number },
): Promise<ResultadoDaSincronizacao> {
  const { orgId, conversa } = args;
  const destino = await destinoDaConversa(admin, orgId, conversa);
  if ("motivo" in destino) return { ok: false, motivo: destino.motivo };
  const canal = getWahaClient()!;

  let etiquetas: "ok" | "falhou" = "ok";
  try {
    await sincronizarEtiquetasDoChat(
      admin,
      canal,
      { organizationId: orgId, channelSessionId: conversa.channel_session_id, nomeNoCanal: destino.nomeNoCanal },
      destino.chatId,
      conversa.id,
    );
  } catch (err) {
    etiquetas = "falhou";
    logger.warn("[sincronizar] etiquetas da conversa não lidas", {
      organization_id: orgId,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  if (conversa.is_group) return { ok: true, etiquetas, mensagens: { status: "grupo" } };
  if (!destino.guardarHistorico) return { ok: true, etiquetas, mensagens: { status: "acervo_desligado" } };

  const { data: criada, error: erroAoCriar } = await admin
    .from("importacoes_de_historico")
    .insert({
      organization_id: orgId,
      channel_session_id: conversa.channel_session_id,
      status: "rodando",
      dias: 365,
      escopo: "todos",
      origem: "manual",
      chat_id: destino.chatId,
      criada_por: args.userId,
    } as never)
    .select("id")
    .single();
  // Uma importação `rodando` por número (índice da 0761): a do número inteiro está andando.
  if (erroAoCriar?.code === "23505") return { ok: true, etiquetas, mensagens: { status: "ocupado" } };
  if (erroAoCriar || !criada) return { ok: false, motivo: "falha_ao_iniciar" };

  const importacaoId = (criada as { id: string }).id;
  const prazo = Date.now() + args.prazoMs;
  let status: "concluida" | "rodando" | "erro" = "rodando";
  let gravadas = 0;
  try {
    while (status === "rodando" && Date.now() < prazo) {
      const r = await rodarUmaRodada(admin, importacaoId, TETO_DA_CONVERSA, { prazo });
      gravadas += r.gravadas;
      status = r.status === "concluida" || r.status === "rodando" ? r.status : "erro";
    }
  } catch (err) {
    status = "erro";
    logger.warn("[sincronizar] rodada da conversa falhou", {
      organization_id: orgId,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
  return { ok: true, etiquetas, mensagens: { status, gravadas } };
}

/**
 * Lida / não lida do CRM para o celular. Falha macia: o estado no CRM já mudou,
 * e o celular é o espelho. Grupo não leva visto (o recibo iria para todos).
 */
export async function marcarNoCelular(
  admin: SupabaseClient,
  args: { orgId: string; conversa: ConversaParaSincronizar; lida: boolean },
): Promise<boolean> {
  try {
    const destino = await destinoDaConversa(admin, args.orgId, args.conversa);
    if ("motivo" in destino) return false;
    if (args.lida) {
      return await marcarConversaComoLida({
        organizationId: args.orgId,
        sessionName: destino.nomeNoCanal,
        chatId: destino.chatId,
      });
    }
    await getWahaClient()!.marcarChatComoNaoLido(destino.nomeNoCanal, destino.chatId);
    return true;
  } catch (err) {
    logger.warn("[sincronizar] estado de leitura não chegou ao celular", {
      organization_id: args.orgId,
      detail: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * "Sincronizar todas": as etiquetas do WhatsApp Business do número inteiro.
 * As mensagens antigas do número seguem pela importação do histórico (prévia e
 * confirmação), que a tela abre logo em seguida.
 */
export async function sincronizarEtiquetasDaConexao(
  admin: SupabaseClient,
  args: { orgId: string; channelSessionId: string },
): Promise<
  | { ok: true; resumo: ResumoDasEtiquetas }
  | { ok: false; motivo: "canal_sem_suporte" | "canal_indisponivel" | "falhou" }
> {
  const { data: canalLido } = await admin
    .from("channel_sessions")
    .select("provider, archived_at")
    .eq("id", args.channelSessionId)
    .eq("organization_id", args.orgId)
    .maybeSingle();
  const canal = canalLido as { provider: string; archived_at: string | null } | null;
  if (!canal || canal.archived_at || canal.provider !== "waha") return { ok: false, motivo: "canal_sem_suporte" };
  const sessao = await lerSessaoDoHistorico(admin, args.orgId, args.channelSessionId);
  const cliente = getWahaClient();
  if (!sessao?.nomeNoCanal || !cliente) return { ok: false, motivo: "canal_indisponivel" };
  try {
    const resumo = await sincronizarEtiquetasDoNumero(admin, cliente, {
      organizationId: args.orgId,
      channelSessionId: args.channelSessionId,
      nomeNoCanal: sessao.nomeNoCanal,
    });
    return { ok: true, resumo };
  } catch (err) {
    logger.warn("[sincronizar] etiquetas do número não lidas", {
      organization_id: args.orgId,
      detail: err instanceof Error ? err.message : String(err),
    });
    return { ok: false, motivo: "falhou" };
  }
}
