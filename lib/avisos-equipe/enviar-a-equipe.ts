/**
 * Uma mensagem do sistema para uma pessoa da equipe, pela fila das mensagens
 * agendadas (caixa de saída, ritmo da conexão e registro de envio de sempre).
 *
 * `se_desconectado: cancelar`: aviso atrasado não serve, então a conexão caída
 * não acumula avisos para despejar quando voltar.
 *
 * O contato da pessoa fica como "sempre atendimento humano" (`ai_opt_out`): se
 * ela responder ao aviso, o agente de IA da empresa não entra na conversa.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { dataLocal, horaEDiaLocal } from "@/lib/avisos-equipe/relatorio-do-dia";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";

export async function agendarParaAEquipe(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    membro: { id: string; nome: string; telefone: string };
    /** Sem ela, vale a conexão que o CRM escolheria para uma conversa nova. */
    channelSessionId: string | null;
    titulo: string;
    texto: string;
    quando: Date;
    tz: string;
    /** Quem configurou: precisa continuar na empresa para a mensagem sair. */
    assinadoPor: string;
  },
): Promise<string> {
  const org = entrada.organizationId;
  const conversa = await openSharedContactConversation(admin, org, {
    phone_number: entrada.membro.telefone,
    name: entrada.membro.nome,
    phone_whatsapp: "sim",
    ...(entrada.channelSessionId ? { channel_session_id: entrada.channelSessionId } : {}),
  });
  let canal = entrada.channelSessionId;
  if (!canal) {
    const { data, error } = await admin
      .from("conversations")
      .select("channel_session_id")
      .eq("organization_id", org)
      .eq("id", conversa.conversation_id)
      .single();
    if (error || !data?.channel_session_id) throw new Error("conversa_sem_canal");
    canal = data.channel_session_id as string;
  }

  const [contato, cadastro] = await Promise.all([
    admin.from("contacts").update({ ai_opt_out: true }).eq("organization_id", org).eq("id", conversa.contact_id).eq("ai_opt_out", false),
    admin.from("equipe_avisos").update({ contact_id: conversa.contact_id }).eq("organization_id", org).eq("id", entrada.membro.id),
  ]);
  if (contato.error) throw new Error(`contato: ${contato.error.message}`);
  if (cadastro.error) throw new Error(`cadastro: ${cadastro.error.message}`);

  const { data, error } = await admin
    .from("mensagens_agendadas")
    .insert({
      organization_id: org,
      conversation_id: conversa.conversation_id,
      contact_id: conversa.contact_id,
      channel_session_id: canal,
      title: entrada.titulo,
      body: entrada.texto,
      scheduled_at: entrada.quando.toISOString(),
      inicio_local: `${dataLocal(entrada.quando, entrada.tz)}T${horaEDiaLocal(entrada.quando, entrada.tz).hora}`,
      tz: entrada.tz,
      se_desconectado: "cancelar",
      created_by_user_id: entrada.assinadoPor,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(`agendamento: ${error?.message ?? "sem id"}`);
  return data.id as string;
}
