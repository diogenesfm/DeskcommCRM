/**
 * Programa de Parceiros — o pedido de envio de WhatsApp (Parceiros → CRM).
 *
 * A decisão inteira mora aqui, com as dependências injetadas: a rota e a fila
 * chamam a MESMA função, e o teste exercita as regras sem banco e sem WhatsApp.
 *
 * As garantias do contrato:
 *  - o mesmo `id` nunca gera duas mensagens: a reserva é um INSERT único por
 *    organização + `pedido_id`, feito ANTES de qualquer envio (409 no repetido);
 *  - fora das 8h às 21h (Brasília) o pedido fica guardado e sai na abertura;
 *  - quem pediu para sair (`contacts.is_blocked`) recebe 422 `optout`;
 *  - o limite diário e o intervalo do número são os do próprio CRM
 *    (`segurarEnvioPorToken`): quando seguram, o pedido vai para a fila do CRM
 *    em vez de voltar erro, porque um 429 faria o Parceiros reenviar o mesmo id
 *    e receber 409 — a mensagem se perderia entre os dois lados.
 */
import { z } from "zod";

import {
  dentroDoHorarioDeEnvio,
  esperaDaTentativa,
  MAXIMO_DE_TENTATIVAS,
  normalizarTelefoneDoPedido,
  ORIGENS_DO_PEDIDO,
  proximaAbertura,
  telefoneParaOCrm,
} from "./regras";

export const pedidoSchema = z.object({
  id: z.string().uuid(),
  telefone: z.string().min(1).max(40),
  texto: z.string().trim().min(1).max(4096),
  modelo: z.string().trim().max(80).optional().nullable(),
  parametros: z.array(z.unknown()).max(30).optional().default([]),
  origem: z.enum(ORIGENS_DO_PEDIDO),
});

export interface PedidoValido {
  pedidoId: string;
  telefone: string;
  texto: string;
  modelo: string | null;
  parametros: unknown[];
  origem: (typeof ORIGENS_DO_PEDIDO)[number];
}

export type MotivoDaRecusa = "sem_whatsapp" | "optout" | "numero_invalido";

export type ResultadoDoEnvio =
  | { ok: true; messageId: string; conversationId: string; contactId: string; status: string }
  | { ok: false; tipo: "sem_whatsapp" | "optout"; detalhe: string }
  /** A mensagem nasceu no CRM e falhou no transporte: pode ter saído. Não repete. */
  | { ok: false; tipo: "incerto"; detalhe: string }
  | { ok: false; tipo: "temporario"; detalhe: string; liberaEm?: Date }
  /** A organização está suspensa (`OrgNaoOperanteError`): nada sai, e nada volta em rajada na reativação. */
  | { ok: false; tipo: "org_parada"; detalhe: string };

export interface SituacaoDoContato {
  bloqueado: boolean;
  pessoal: boolean;
  semWhatsapp: boolean;
}

export interface CamposDoPedido {
  status?: "recebido" | "na_fila" | "enviado" | "recusado" | "falhou";
  motivo?: string | null;
  tentativas?: number;
  contact_id?: string | null;
  conversation_id?: string | null;
  message_id?: string | null;
  enviado_em?: string | null;
}

export interface DepsDoPedido {
  agora(): Date;
  /** INSERT único. `"repetido"` quando o `pedido_id` já existe nesta organização. */
  reservar(pedido: PedidoValido): Promise<{ id: string } | "repetido">;
  marcar(id: string, campos: CamposDoPedido): Promise<void>;
  /** Apaga a reserva quando nada pôde ser feito, para o Parceiros tentar de novo. */
  liberar(id: string): Promise<void>;
  situacaoDoContato(telefoneDoCrm: string): Promise<SituacaoDoContato | null>;
  enviar(pedido: PedidoValido, reservaId: string): Promise<ResultadoDoEnvio>;
  /** Pede à fila do CRM (event_log) que tente o pedido de novo em `quando`. */
  agendarFila(reservaId: string, quando: Date): Promise<void>;
}

export type RespostaDoPedido =
  | { http: 200; corpo: { status: "enviado" | "na_fila"; mensagem_id: string } }
  | { http: 400; corpo: { erro: "pedido_invalido"; detalhes: string[] } }
  | { http: 409; corpo: { erro: "id_repetido" } }
  | { http: 422; corpo: { motivo: MotivoDaRecusa } }
  | { http: 503; corpo: { erro: "indisponivel" } };

export function validarPedido(
  bruto: unknown,
): { ok: true; pedido: PedidoValido } | { ok: false; resposta: RespostaDoPedido } {
  const lido = pedidoSchema.safeParse(bruto);
  if (!lido.success) {
    const detalhes = lido.error.issues.map((i) => `${i.path.join(".") || "corpo"}: ${i.message}`);
    // Telefone fora do formato é recusa definitiva do contrato, não erro de formato.
    return { ok: false, resposta: { http: 400, corpo: { erro: "pedido_invalido", detalhes } } };
  }
  const telefone = normalizarTelefoneDoPedido(lido.data.telefone);
  if (!telefone) return { ok: false, resposta: { http: 422, corpo: { motivo: "numero_invalido" } } };
  return {
    ok: true,
    pedido: {
      pedidoId: lido.data.id,
      telefone,
      texto: lido.data.texto,
      modelo: lido.data.modelo ?? null,
      parametros: lido.data.parametros,
      origem: lido.data.origem,
    },
  };
}

/** O que a fila deve fazer depois de uma tentativa. */
export type DesfechoDaTentativa =
  | { tipo: "enviado"; messageId: string; status: string }
  | { tipo: "recusado"; motivo: "sem_whatsapp" | "optout" }
  | { tipo: "reagendar"; quando: Date; motivo: string }
  | { tipo: "desistiu"; motivo: string }
  | { tipo: "org_parada" };

/**
 * Uma tentativa de envio de um pedido já reservado. Usada pela rota (dentro do
 * horário) e pela fila. Nunca lança: o que não deu certo vira desfecho.
 */
export async function tentarEnviar(
  deps: DepsDoPedido,
  pedido: PedidoValido,
  reservaId: string,
  tentativasAntes: number,
): Promise<DesfechoDaTentativa> {
  const agora = deps.agora();
  const tentativas = tentativasAntes + 1;

  if (!dentroDoHorarioDeEnvio(agora)) {
    await deps.marcar(reservaId, { status: "na_fila", motivo: "fora_do_horario" });
    return { tipo: "reagendar", quando: proximaAbertura(agora), motivo: "fora_do_horario" };
  }

  let situacao: SituacaoDoContato | null = null;
  try {
    situacao = await deps.situacaoDoContato(telefoneParaOCrm(pedido.telefone));
  } catch {
    situacao = null; // sem a leitura, o envio confere o bloqueio de novo
  }
  if (situacao?.bloqueado || situacao?.pessoal) {
    await deps.marcar(reservaId, { status: "recusado", motivo: "optout", tentativas });
    return { tipo: "recusado", motivo: "optout" };
  }
  if (situacao?.semWhatsapp) {
    await deps.marcar(reservaId, { status: "recusado", motivo: "sem_whatsapp", tentativas });
    return { tipo: "recusado", motivo: "sem_whatsapp" };
  }

  let resultado: ResultadoDoEnvio;
  try {
    resultado = await deps.enviar(pedido, reservaId);
  } catch (erro) {
    resultado = {
      ok: false,
      tipo: "temporario",
      detalhe: erro instanceof Error ? erro.message.slice(0, 200) : "erro_desconhecido",
    };
  }

  if (resultado.ok) {
    await deps.marcar(reservaId, {
      status: "enviado",
      motivo: null,
      tentativas,
      contact_id: resultado.contactId,
      conversation_id: resultado.conversationId,
      message_id: resultado.messageId,
      enviado_em: agora.toISOString(),
    });
    return { tipo: "enviado", messageId: resultado.messageId, status: resultado.status };
  }

  if (resultado.tipo === "optout" || resultado.tipo === "sem_whatsapp") {
    await deps.marcar(reservaId, { status: "recusado", motivo: resultado.tipo, tentativas });
    return { tipo: "recusado", motivo: resultado.tipo };
  }

  if (resultado.tipo === "org_parada") {
    // Não é recusa do contato (nada de optout) nem falha a repetir: a conta parou.
    await deps.marcar(reservaId, { status: "falhou", motivo: "org_parada", tentativas });
    return { tipo: "org_parada" };
  }

  if (resultado.tipo === "incerto" || tentativas >= MAXIMO_DE_TENTATIVAS) {
    await deps.marcar(reservaId, { status: "falhou", motivo: resultado.detalhe, tentativas });
    return { tipo: "desistiu", motivo: resultado.detalhe };
  }
  const espera = new Date(agora.getTime() + esperaDaTentativa(tentativas));
  const liberaEm = resultado.tipo === "temporario" ? resultado.liberaEm : undefined;
  const quando = liberaEm && liberaEm > espera ? liberaEm : espera;
  await deps.marcar(reservaId, { status: "na_fila", motivo: resultado.detalhe, tentativas });
  return { tipo: "reagendar", quando, motivo: resultado.detalhe };
}

/** O pedido que chega pela rota. */
export async function receberPedido(deps: DepsDoPedido, bruto: unknown): Promise<RespostaDoPedido> {
  const validado = validarPedido(bruto);
  if (!validado.ok) return validado.resposta;
  const { pedido } = validado;

  let reserva: { id: string } | "repetido";
  try {
    reserva = await deps.reservar(pedido);
  } catch {
    return { http: 503, corpo: { erro: "indisponivel" } };
  }
  if (reserva === "repetido") return { http: 409, corpo: { erro: "id_repetido" } };

  let desfecho: DesfechoDaTentativa;
  try {
    desfecho = await tentarEnviar(deps, pedido, reserva.id, 0);
  } catch {
    // Nem o registro do desfecho foi possível: devolve a vez ao Parceiros.
    await deps.liberar(reserva.id).catch(() => undefined);
    return { http: 503, corpo: { erro: "indisponivel" } };
  }

  switch (desfecho.tipo) {
    case "enviado":
      // `queued` = a conexão está fora; o CRM manda quando ela voltar.
      return {
        http: 200,
        corpo: { status: desfecho.status === "queued" ? "na_fila" : "enviado", mensagem_id: desfecho.messageId },
      };
    case "recusado":
      return { http: 422, corpo: { motivo: desfecho.motivo } };
    case "reagendar":
      try {
        await deps.agendarFila(reserva.id, desfecho.quando);
      } catch {
        await deps.liberar(reserva.id).catch(() => undefined);
        return { http: 503, corpo: { erro: "indisponivel" } };
      }
      return { http: 200, corpo: { status: "na_fila", mensagem_id: reserva.id } };
    case "org_parada":
      // Conta suspensa: nada foi enviado. A reserva sai para o Parceiros poder
      // repetir o mesmo id quando a conta voltar.
      await deps.liberar(reserva.id).catch(() => undefined);
      return { http: 503, corpo: { erro: "indisponivel" } };
    case "desistiu":
      // A mensagem nasceu no CRM e falhou no transporte (ou esgotou as
      // tentativas): ela está na conversa, marcada como falha. O mesmo id não
      // pode gerar outra, então a resposta é a definitiva: está registrado.
      return { http: 200, corpo: { status: "na_fila", mensagem_id: reserva.id } };
  }
}
