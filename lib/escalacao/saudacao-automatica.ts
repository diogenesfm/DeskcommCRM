/**
 * SAUDAÇÃO AUTOMÁTICA DO WHATSAPP BUSINESS — quem falou foi o aplicativo, não
 * uma pessoa, e a IA não pode se calar por causa dela.
 *
 * O WhatsApp Business manda sozinho a "Mensagem de saudação" e a "Mensagem de
 * ausência". Elas saem do aparelho, entram pela ingestão como qualquer fala do
 * celular (`fromMe`), e `pausarIaPorAtendimentoManual` entendia "uma pessoa
 * assumiu". Medido em produção (28/12/2026): a saudação caiu em 9 conversas numa
 * tarde, a IA se calou nas 9, e cinco clientes que responderam a ela ficaram sem
 * resposta.
 *
 * ## Como se reconhece, sem configurar nada
 *
 * O provedor não marca a mensagem como automática. O que a denuncia é o HÁBITO
 * do texto: o mesmo corpo, em conversas diferentes, sempre colado à mensagem do
 * cliente. Na medição, as automáticas de dois números ficaram coladas em 9 de 9
 * e 87 de 95 envios; os textos que a equipe cola à mão, repetidos em até 480
 * conversas, ficaram coladas em 11% das vezes ou menos. Por isso a régua é a
 * MAIORIA dos envios, e não um envio rápido isolado: numa conversa ao vivo,
 * cliente e atendente escrevem no mesmo segundo por acaso.
 *
 * As primeiras conversas de um texto novo ainda pausam a IA (não há hábito a
 * ler). É o lado seguro: na dúvida, vale a pausa de sempre. Falha de leitura
 * também devolve `false`. Nunca lança.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** Motivo que vai no `audit` da mensagem quando a pausa é dispensada. */
export const MOTIVO_PAUSA_PULADA_SAUDACAO_AUTOMATICA = "saudacao_automatica_do_whatsapp";

/** Texto curto ("Olá, bom dia") se repete à mão o dia todo: não serve de prova. */
const TAMANHO_MINIMO = 60;
/** O corpo vai na URL da consulta; saudação do aplicativo é bem menor que isto. */
const TAMANHO_MAXIMO = 1_000;
/** Em quantas conversas o texto precisa ter saído, contando a atual. */
const CONVERSAS_MINIMAS = 3;
const FRACAO_COLADA = 2 / 3;
/** O carimbo do WhatsApp tem precisão de segundo e pode chegar fora de ordem. */
const ANTES_MS = 5_000;
const DEPOIS_MS = 3_000;
const JANELA_MS = 30 * 24 * 60 * 60 * 1000;
const AMOSTRA = 20;

interface Envio {
  conversation_id: string;
  sent_at: string;
}

/** A decisão, pura: a maioria dos envios deste texto está colada a uma entrada? */
export function textoTemHabitoDeAutomatico(envios: readonly Envio[], entradas: readonly Envio[]): boolean {
  const porConversa = new Map<string, number[]>();
  for (const e of entradas) {
    const lista = porConversa.get(e.conversation_id) ?? [];
    lista.push(new Date(e.sent_at).getTime());
    porConversa.set(e.conversation_id, lista);
  }
  if (new Set(envios.map((e) => e.conversation_id)).size < CONVERSAS_MINIMAS) return false;
  const colados = envios.filter((envio) => {
    const saiu = new Date(envio.sent_at).getTime();
    return (porConversa.get(envio.conversation_id) ?? []).some(
      (entrou) => entrou >= saiu - ANTES_MS && entrou <= saiu + DEPOIS_MS,
    );
  });
  return colados.length / envios.length >= FRACAO_COLADA;
}

/** Chamar DEPOIS de gravar a mensagem: o envio atual conta como um dos casos. */
export async function ehSaudacaoAutomatica(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string; body: string | null; agora?: Date },
): Promise<boolean> {
  const { organizationId, channelSessionId, body } = input;
  if (!body || body.trim().length < TAMANHO_MINIMO || body.length > TAMANHO_MAXIMO) return false;
  try {
    const desde = new Date((input.agora ?? new Date()).getTime() - JANELA_MS).toISOString();
    const { data: saidas, error } = await admin
      .from("messages")
      .select("conversation_id, sent_at")
      .eq("organization_id", organizationId)
      .eq("channel_session_id", channelSessionId)
      .eq("direction", "outbound")
      .eq("sent_via", "external_device")
      .eq("body", body)
      .gte("sent_at", desde)
      .order("sent_at", { ascending: false })
      .limit(AMOSTRA);
    if (error) throw new Error(error.message);
    const envios = (saidas ?? []) as Envio[];
    // Corta antes das outras leituras: é o caso de quase toda fala do celular.
    if (new Set(envios.map((e) => e.conversation_id)).size < CONVERSAS_MINIMAS) return false;

    // Uma leitura estreita por envio (índice conversation_id + sent_at). Uma só
    // para todos traria o histórico inteiro e bateria no teto de linhas da API.
    const leituras = await Promise.all(
      envios.map(async (envio) => {
        const saiu = new Date(envio.sent_at).getTime();
        const { data, error: erroDaEntrada } = await admin
          .from("messages")
          .select("conversation_id, sent_at")
          .eq("organization_id", organizationId)
          .eq("conversation_id", envio.conversation_id)
          .eq("direction", "inbound")
          .gte("sent_at", new Date(saiu - ANTES_MS).toISOString())
          .lte("sent_at", new Date(saiu + DEPOIS_MS).toISOString())
          .limit(1);
        if (erroDaEntrada) throw new Error(erroDaEntrada.message);
        return (data ?? []) as Envio[];
      }),
    );
    return textoTemHabitoDeAutomatico(envios, leituras.flat());
  } catch (err) {
    logger.warn("[saudacao-automatica] leitura falhou — a pausa da IA vale como antes", {
      organization_id: organizationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "erro",
    });
    return false;
  }
}
