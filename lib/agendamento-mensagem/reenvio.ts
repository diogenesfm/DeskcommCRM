/**
 * O reenvio de uma mensagem agendada deu certo: o agendamento (ou a ocorrência
 * da série) deixa de constar como "Falhou".
 *
 * Service role porque a tabela só aceita escrita do servidor. Quem chama já
 * conferiu, pela sessão, que a pessoa enxerga e pode reenviar a mensagem. Falha
 * aqui só registra log: a mensagem já saiu, e devolver erro convidaria a um
 * segundo envio.
 */
import { origemAgendada } from "@/lib/agendamento-mensagem/origem";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export async function registrarReenvioDoAgendamento(
  organizationId: string,
  mensagem: { id: string; sent_via?: string | null; metadata?: unknown },
): Promise<void> {
  const origem = origemAgendada(mensagem);
  if (!origem) return;
  try {
    const admin = createAdminClient();
    const desfecho = { status: "encaminhada", message_id: mensagem.id, motivo: null };
    let linha = admin
      .from("mensagens_agendadas")
      .update({ ...desfecho, nova_tentativa_em: null, updated_at: new Date().toISOString() })
      .eq("id", origem.agendamentoId)
      .eq("organization_id", organizationId)
      .eq("status", "falhou");
    if (origem.previstaPara) {
      // Série: a linha só é desta ocorrência quando ela foi a última.
      linha = linha.eq("scheduled_at", origem.previstaPara);
      const { error } = await admin
        .from("mensagens_agendadas_envios")
        .update(desfecho)
        .eq("agendamento_id", origem.agendamentoId)
        .eq("organization_id", organizationId)
        .eq("prevista_para", origem.previstaPara)
        .eq("status", "falhou");
      if (error) throw new Error(error.message);
    }
    const { error } = await linha;
    if (error) throw new Error(error.message);
  } catch (err) {
    logger.error("[mensagens-agendadas] reenvio saiu, mas o agendamento não foi atualizado", {
      agendamento: origem.agendamentoId,
      erro: err instanceof Error ? err.message : String(err),
    });
  }
}
