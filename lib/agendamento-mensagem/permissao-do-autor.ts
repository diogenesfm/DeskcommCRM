/**
 * QUEM AGENDA PODE ENVIAR POR ESTA CONEXÃO? As mesmas duas perguntas do envio
 * direto (`messages/_handler.ts`): a permissão de responder pelo canal e o número
 * que é de outro atendente.
 *
 * Perguntadas duas vezes, de propósito:
 *  - na TELA (criar, editar, devolver à fila), para a recusa ser na hora;
 *  - no CRON, depois de escolhida a conexão que vai enviar. Ela pode não ser a do
 *    agendamento (o número foi lido de novo), e a permissão pode ter mudado.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { roleAtLeast } from "@/lib/auth/types";
import {
  SEM_PERMISSAO_DE_RESPOSTA,
  sessaoPodeResponderPeloCanal,
  TEXTO_SEM_PERMISSAO_DE_RESPOSTA,
} from "@/lib/channels/acesso-ao-canal";
import { MENSAGEM_DO_NUMERO, quadroDoNumero, vereditoDoNumero } from "@/lib/channels/numero-do-atendente";

export interface Recusa {
  codigo: string;
  mensagem: string;
  status: number;
}

/** Pela SESSÃO de quem está na tela. `null` = pode. */
export async function recusaParaAgendar(
  sessao: SupabaseClient,
  organizationId: string,
  userId: string,
  canalId: string | null | undefined,
): Promise<Recusa | null> {
  if (!canalId || !(await sessaoPodeResponderPeloCanal(sessao, organizationId, canalId))) {
    return { codigo: SEM_PERMISSAO_DE_RESPOSTA, mensagem: TEXTO_SEM_PERMISSAO_DE_RESPOSTA, status: 403 };
  }
  const { data: canal, error } = await sessao
    .from("channel_sessions")
    .select("provider")
    .eq("id", canalId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const numero = error
    ? null
    : await quadroDoNumero(sessao, {
        organizationId,
        channelSessionId: canalId,
        provider: (canal?.provider as string | null | undefined) ?? null,
        userId,
      });
  if (!numero || numero.leitura === "indisponivel") {
    return {
      codigo: "numero_do_atendente_indisponivel",
      mensagem: "Não foi possível conferir o número desta conversa. Nada foi enviado.",
      status: 503,
    };
  }
  const veredito = vereditoDoNumero(numero.quadro);
  return veredito.ok ? null : { codigo: veredito.codigo, mensagem: MENSAGEM_DO_NUMERO[veredito.codigo], status: 409 };
}

/**
 * No CRON, sem sessão: `fn_acesso_ao_canal` responde por `auth.uid()` e aqui não
 * há nenhum, então a regra dela é lida das tabelas. Mudou lá, muda aqui.
 * Leitura que falha LANÇA: o cron não envia e tenta de novo.
 */
export async function autorPodeResponder(
  admin: SupabaseClient,
  ag: { organization_id: string; created_by_user_id: string | null; channel_session_id: string },
): Promise<boolean> {
  const userId = ag.created_by_user_id;
  if (!userId) return false;
  const org = ag.organization_id;
  const canalId = ag.channel_session_id;

  const [canal, vinculo, regras, setores] = await Promise.all([
    admin.from("channel_sessions").select("provider, is_private").eq("id", canalId).eq("organization_id", org).maybeSingle(),
    admin
      .from("user_organizations")
      .select("role")
      .eq("organization_id", org)
      .eq("user_id", userId)
      .is("revoked_at", null)
      .maybeSingle(),
    admin
      .from("channel_session_access")
      .select("user_id, sector_id, can_view, can_reply")
      .eq("organization_id", org)
      .eq("channel_session_id", canalId),
    admin.from("attendant_sector_members").select("sector_id").eq("organization_id", org).eq("user_id", userId),
  ]);
  const erro = canal.error ?? vinculo.error ?? regras.error ?? setores.error;
  if (erro) throw new Error(`leitura_da_permissao_falhou: ${erro.message}`);
  const papel = vinculo.data?.role;
  if (!canal.data || !roleAtLeast(papel, "agent")) return false;

  const lista = (regras.data ?? []) as Array<{
    user_id: string | null;
    sector_id: string | null;
    can_view: boolean;
    can_reply: boolean;
  }>;
  const meusSetores = new Set((setores.data ?? []).map((s) => s.sector_id as string));
  const privada = canal.data.is_private === true;
  const pode =
    roleAtLeast(papel, "admin") ||
    (!privada && (lista.length === 0 || roleAtLeast(papel, "manager"))) ||
    lista.some(
      (r) => r.can_view && r.can_reply && (r.user_id === userId || (r.sector_id !== null && meusSetores.has(r.sector_id))),
    );
  if (!pode) return false;

  const numero = await quadroDoNumero(admin, {
    organizationId: org,
    channelSessionId: canalId,
    provider: (canal.data.provider as string | null) ?? null,
    userId,
  });
  if (numero.leitura === "indisponivel") throw new Error("leitura_do_numero_falhou");
  return vereditoDoNumero(numero.quadro).ok;
}
