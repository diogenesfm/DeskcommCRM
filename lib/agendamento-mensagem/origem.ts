/**
 * ESTA MENSAGEM SAIU DE UM AGENDAMENTO? E de quem?
 *
 * O envio agendado grava `sent_via = 'automation'` (quem dispara é o relógio),
 * mas o texto e a decisão são de uma PESSOA da equipe, e o cron só encaminha se
 * ela ainda tiver acesso. Três lugares precisam separar as duas coisas: o modo de
 * teste do canal (que segura a IA e as regras, não a pessoa), o motor que manda a
 * fila ao reconectar e o botão "Reenviar agora".
 *
 * `sent_via` entra na régua de propósito: `metadata` de uma integração vem do
 * corpo do pedido, e sozinho não prova nada. `automation` só o servidor grava.
 */
export const ORIGEM_AGENDADA = "scheduled_message";

export interface OrigemAgendada {
  agendamentoId: string;
  /** Quem agendou. `null` nas mensagens de antes deste campo. */
  autorId: string | null;
  /** Só em série: a data prevista da ocorrência que gerou a mensagem. */
  previstaPara: string | null;
}

export function origemAgendada(m: { sent_via?: string | null; metadata?: unknown }): OrigemAgendada | null {
  if (m.sent_via !== "automation") return null;
  const meta = (m.metadata ?? {}) as Record<string, unknown>;
  if (meta.source !== ORIGEM_AGENDADA || typeof meta.scheduled_message_id !== "string") return null;
  const prefixo = `scheduled:${meta.scheduled_message_id}:`;
  const chave = typeof meta.idempotency_key === "string" ? meta.idempotency_key : "";
  return {
    agendamentoId: meta.scheduled_message_id,
    autorId: typeof meta.scheduled_by_user_id === "string" ? meta.scheduled_by_user_id : null,
    previstaPara: chave.startsWith(prefixo) ? chave.slice(prefixo.length) : null,
  };
}
