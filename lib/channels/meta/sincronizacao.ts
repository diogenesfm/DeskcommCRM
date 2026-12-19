/**
 * Pede à Meta os contatos e o histórico do número em coexistência
 * (`POST /{phone_number_id}/smb_app_data`).
 *
 * Cada pedido vale UMA vez por conexão e só nas primeiras 24 horas; depois disso
 * só desconectando e conectando de novo. Por isso só se pede com o endereço deste
 * canal registrado na Meta, e só se repete o que ela não aceitou.
 *
 * A resposta é só "aceito": os dados chegam depois, pelo webhook.
 */
import { logger } from "@/lib/logger";

import { ENDERECO_NAO_REGISTRADO } from "../motivo-desconexao-da-meta";
import { graphBaseUrl } from "./graph-base";
import { gravarEstadoDaSincronizacao, type EstadoDaSincronizacao } from "./sincronizacao-estado";

export type ParteDaSincronizacao = "contatos" | "historico";

const TIPO_NA_META: Record<ParteDaSincronizacao, string> = {
  contatos: "smb_app_state_sync",
  historico: "history",
};
const TEMPO_LIMITE_MS = 15_000;

async function pedir(phoneNumberId: string, token: string, parte: ParteDaSincronizacao): Promise<string | null> {
  try {
    const res = await fetch(`${graphBaseUrl()}/${phoneNumberId}/smb_app_data`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", sync_type: TIPO_NA_META[parte] }),
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
    if (res.ok) return null;
    const corpo = (await res.json().catch(() => null)) as {
      error?: { message?: string; error_user_msg?: string; error_data?: { details?: string } };
    } | null;
    const e = corpo?.error;
    return (e?.error_data?.details ?? e?.error_user_msg ?? e?.message ?? `http_${res.status}`).slice(0, 300);
  } catch (err) {
    return err instanceof Error && err.name === "TimeoutError" ? "a Meta demorou a responder" : "rede indisponível";
  }
}

/**
 * O que ainda falta pedir. `null` (nunca pedido) = as duas partes. Com erro
 * gravado, pede de novo mesmo tendo um aceite: o aceite pode ser da conexão anterior.
 */
export function partesAPedir(estado: EstadoDaSincronizacao | null): ParteDaSincronizacao[] {
  const faltam: ParteDaSincronizacao[] = [];
  if (!estado?.contatos_aceito_em || estado.contatos_erro) faltam.push("contatos");
  if (!estado?.historico_aceito_em || estado.historico_erro) faltam.push("historico");
  return faltam;
}

/** Nunca lança. Contatos primeiro, para as conversas já nascerem com nome. */
export async function pedirSincronizacao(input: {
  organizationId: string;
  channelSessionId: string;
  phoneNumberId: string;
  token: string;
  partes: readonly ParteDaSincronizacao[];
  /** O endereço deste canal está registrado na Meta? */
  enderecoRegistrado: boolean;
  conexaoNova: boolean;
}): Promise<Record<ParteDaSincronizacao, string | null>> {
  const alvo = { organizationId: input.organizationId, channelSessionId: input.channelSessionId };
  // Só zera quando a Meta ACEITA: quem refaz a conexão sem ter desconectado recebe
  // uma recusa, e o histórico que já entrou continua contado.
  let zerar = input.conexaoNova;
  const recusas: Record<string, string> = {};

  const erros: Record<ParteDaSincronizacao, string | null> = { contatos: null, historico: null };
  for (const parte of (["contatos", "historico"] as const).filter((p) => input.partes.includes(p))) {
    const erro = input.enderecoRegistrado
      ? await pedir(input.phoneNumberId, input.token, parte)
      : ENDERECO_NAO_REGISTRADO;
    erros[parte] = erro;
    if (erro) logger.warn("[meta.sincronizacao] pedido não aceito", { parte, motivo: erro });
    if (erro) {
      recusas[`${parte}_erro`] = erro;
      await gravarEstadoDaSincronizacao(alvo, { campos: { [`${parte}_erro`]: erro } });
      continue;
    }
    await gravarEstadoDaSincronizacao(alvo, {
      zerar,
      campos: { ...recusas, [`${parte}_aceito_em`]: new Date().toISOString(), [`${parte}_erro`]: null },
    });
    zerar = false;
  }
  return erros;
}
