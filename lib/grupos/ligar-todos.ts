/**
 * "Ligar todos os grupos" de um número (melhorias de dez/2026).
 *
 * Os grupos só entram na Inbox um a um, ligados em Conexões › Grupos. Para quem
 * usa os grupos como canal do time, isso deixava a Inbox sem grupo nenhum até
 * alguém ligar cada um. Aqui:
 *
 *  1. o filtro do WhatsApp é confirmado UMA vez (a mesma invariante do ligar de
 *     um grupo: nada fica "ligado" no banco sem estar ligado no WhatsApp);
 *  2. todo grupo que o número tem hoje e está desligado é ligado (auditoria por grupo);
 *  3. `channel_sessions.grupos_automaticos` passa a valer: grupo NOVO do número
 *     entra sozinho na Inbox na primeira mensagem (`grupoLigadoOuAutomatico`).
 *
 * Desligar o automático não desliga os grupos já ligados: cada um continua
 * sendo desligado na tela, como antes.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { GrupoError, type DepsDeGrupos } from "@/lib/grupos/servico";

export async function ligarTodosOsGrupos(
  deps: DepsDeGrupos,
  admin: SupabaseClient,
  e: { organizationId: string; channelSessionId: string; actorUserId: string; requestId: string },
): Promise<{ ligados: number; total: number }> {
  const s = await deps.db.lerSessao(e.organizationId, e.channelSessionId);
  if (!s) throw new GrupoError("sessao_nao_encontrada");
  if (s.groupsCapability === "none") throw new GrupoError("canal_sem_grupos");

  let confirmou: boolean;
  try {
    confirmou = await deps.setGroupIntake(s.provider, s.sessionRef, true);
  } catch {
    confirmou = false;
  }
  if (!confirmou) throw new GrupoError("filtro_nao_confirmado");

  const doWhatsApp = await deps.listGroups(s.provider, s.sessionRef);
  const linhas = await deps.db.listarLinhas(e.organizationId, e.channelSessionId);
  const jaLigados = new Set(linhas.filter((l) => l.enabled).map((l) => l.group_chat_id));
  const agora = deps.agora().toISOString();
  let ligados = 0;
  for (const g of doWhatsApp) {
    if (!/^[\d-]+@g\.us$/.test(g.chatId) || jaLigados.has(g.chatId)) continue;
    const row = await deps.db.gravarLinha(e.organizationId, e.channelSessionId, {
      group_chat_id: g.chatId,
      subject: g.subject ?? null,
      enabled: true,
      enabled_at: agora,
      enabled_by_user_id: e.actorUserId,
    });
    ligados += 1;
    await deps.audit({
      action: "channel.group_enabled",
      organizationId: e.organizationId,
      actorUserId: e.actorUserId,
      resourceId: row.id,
      requestId: e.requestId,
      metadata: { channel_session_id: e.channelSessionId, group_chat_id: g.chatId, filtro_confirmado: true, em_lote: true },
    });
  }

  await definirGruposAutomaticos(admin, e.organizationId, e.channelSessionId, true);
  await deps.audit({
    action: "channel.groups_enabled_all",
    organizationId: e.organizationId,
    actorUserId: e.actorUserId,
    resourceId: e.channelSessionId,
    requestId: e.requestId,
    metadata: { ligados, total: doWhatsApp.length, grupos_automaticos: true },
  });
  return { ligados, total: doWhatsApp.length };
}

export async function definirGruposAutomaticos(
  admin: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
  valor: boolean,
): Promise<void> {
  const { error } = await admin
    .from("channel_sessions")
    .update({ grupos_automaticos: valor })
    .eq("organization_id", organizationId)
    .eq("id", channelSessionId);
  if (error) throw error;
}

export async function gruposAutomaticos(
  admin: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
): Promise<boolean> {
  const { data } = await admin
    .from("channel_sessions")
    .select("grupos_automaticos")
    .eq("organization_id", organizationId)
    .eq("id", channelSessionId)
    .maybeSingle();
  return (data as { grupos_automaticos?: boolean } | null)?.grupos_automaticos === true;
}
