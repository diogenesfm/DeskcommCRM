/**
 * O que a linha do Relatório diz sobre um agendamento que já teve desfecho.
 *
 * `encaminhada` NÃO é "enviada": o cron entregou ao envio, e a mensagem pode
 * estar em `queued`/`sending` esperando o canal. Quando há mensagem, é o status
 * DELA que manda (doc 314, pendência 2).
 */
export type TomDoDesfecho = "success" | "warning" | "error" | "neutral";

export interface AgendamentoComMensagem {
  status: "agendada" | "encaminhada" | "falhou" | "cancelada";
  mensagem: { status: string } | null;
  motivo?: string | null;
}

const SAIU = new Set(["sent", "delivered", "read"]);

/** A chave do desfecho; o texto na tela sai de um `t("…")` literal por chave, no componente. */
export type Desfecho = "enviada" | "na_fila" | "falhou" | "cancelada";

/** Cancelada porque algo impediu, e não porque alguém quis: esta também se reenvia. */
const CANCELADA_SEM_QUERER = new Set(["numero_desconectado", "sem_acesso"]);

/** A régua do "Reenviar agora", lida pela tela e pela rota. */
export function podeReenviarAgendamento(a: AgendamentoComMensagem): boolean {
  if (a.status === "cancelada") return CANCELADA_SEM_QUERER.has(a.motivo ?? "");
  return a.status !== "agendada" && desfechoDoAgendamento(a).desfecho === "falhou";
}

/**
 * Dá para cancelar o que ainda vai sair: o agendamento pendente e o que falhou e
 * está esperando a nova tentativa. A mesma régua na tela e na rota.
 */
export function podeCancelarAgendamento(a: { status: AgendamentoComMensagem["status"]; nova_tentativa_em?: string | null }): boolean {
  return a.status === "agendada" || (a.status !== "cancelada" && Boolean(a.nova_tentativa_em));
}

export function desfechoDoAgendamento(a: AgendamentoComMensagem): { desfecho: Desfecho; tom: TomDoDesfecho } {
  if (a.status === "cancelada") return { desfecho: "cancelada", tom: "neutral" };
  if (a.status === "falhou" || a.mensagem?.status === "failed") return { desfecho: "falhou", tom: "error" };
  if (a.status === "encaminhada" && a.mensagem && SAIU.has(a.mensagem.status)) return { desfecho: "enviada", tom: "success" };
  return { desfecho: "na_fila", tom: "warning" };
}
