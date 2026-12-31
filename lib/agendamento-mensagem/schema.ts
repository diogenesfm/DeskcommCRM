import { z } from "zod";
import { indiceComLegenda, MAX_ANEXOS } from "@/lib/agendamento-mensagem/anexos";
import {
  RECORRENCIAS,
  motivoRegraInvalida,
  primeiraOcorrencia,
  proximaOcorrenciaDepois,
  type RegraDeRecorrencia,
} from "@/lib/agendamento-mensagem/recorrencia";

/**
 * Edição de uma mensagem de texto agendada: o texto, a série (recorrência, início,
 * término opcional) e o que fazer se o número estiver fora do ar. Contato e número
 * NÃO vêm do corpo: saem da conversa, lida pela sessão.
 *
 * O horário vem como hora de parede (`inicio_local`, `YYYY-MM-DDTHH:mm`) no fuso
 * do navegador (`tz`). O servidor calcula o instante da primeira ocorrência; o
 * cliente nunca manda `scheduled_at`.
 */
/**
 * Anexo do agendamento (imagem, vídeo, áudio ou documento). Sobe antes por
 * `POST /api/v1/mensagens-agendadas/midia` e fica na pasta `<org>/avisos/`, a
 * mesma dos avisos à equipe: o envio (`envio.ts`) copia de lá para a conversa.
 */
export const midiaDoAgendamentoSchema = z.object({
  path: z.string().min(1).max(512),
  tipo: z.enum(["image", "video", "audio", "document"]),
  mime: z.string().min(1).max(160),
  nome: z.string().min(1).max(255).nullable().optional(),
  tamanho: z.number().int().positive().max(100 * 1024 * 1024),
});
export type MidiaDoAgendamento = z.infer<typeof midiaDoAgendamentoSchema>;

/** O anexo é da pasta desta empresa? (o envio confere de novo) */
export function midiaDoAgendamentoDaEmpresa(path: string, organizationId: string): boolean {
  return path.startsWith(`${organizationId}/avisos/`) && !path.includes("..") && !path.includes("//");
}

/**
 * Texto e anexo juntos fazem sentido? Sem nenhum dos dois não há mensagem; áudio
 * sai como voz, que no WhatsApp não tem legenda: texto só com áudios se perderia.
 * `null` = tudo certo.
 */
export function motivoDoConteudoInvalido(body: string, anexos: ReadonlyArray<Pick<MidiaDoAgendamento, "tipo">>): string | null {
  if (!body.trim() && anexos.length === 0) return "mensagem_vazia";
  if (body.trim() && anexos.length > 0 && indiceComLegenda(anexos) < 0) return "audio_sem_texto";
  return null;
}

/**
 * A lista de anexos do corpo. `midia` (um só) é a forma da tela anterior, que uma
 * aba aberta desde antes da atualização ainda manda. `undefined` = a tela não
 * mexeu nos anexos; lista vazia = tirou todos.
 */
export function anexosDoCorpo(v: {
  midia?: MidiaDoAgendamento | null;
  midias?: MidiaDoAgendamento[];
}): MidiaDoAgendamento[] | undefined {
  if (v.midias) return v.midias;
  if (v.midia === undefined) return undefined;
  return v.midia ? [v.midia] : [];
}

const dataLocal = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "data_local_invalida");

export const editarAgendamentoSchema = z
  .object({
    title: z.string().trim().max(120).optional().nullable(),
    // Pode ficar vazio quando há anexo: quem confere é `motivoDoConteudoInvalido`.
    body: z.string().trim().max(4096).default(""),
    midia: midiaDoAgendamentoSchema.nullable().optional(),
    midias: z.array(midiaDoAgendamentoSchema).max(MAX_ANEXOS).optional(),
    recorrencia: z.enum(RECORRENCIAS).default("nenhuma"),
    intervalo_dias: z.number().int().min(1).max(365).optional().nullable(),
    inicio_local: dataLocal,
    termino_local: dataLocal.optional().nullable(),
    tz: z.string().min(1).max(64),
    se_desconectado: z.enum(["esperar", "cancelar"]).default("esperar"),
  })
  .strict();

/** Criação: a edição mais a conversa onde o atendente agendou. */
export const criarAgendamentoSchema = editarAgendamentoSchema.extend({ conversation_id: z.uuid() }).strict();

/** A regra de recorrência a partir do corpo validado. */
export function regraDoCorpo(v: {
  recorrencia: RegraDeRecorrencia["recorrencia"];
  intervalo_dias?: number | null;
  inicio_local: string;
  termino_local?: string | null;
  tz: string;
}): RegraDeRecorrencia {
  return {
    recorrencia: v.recorrencia,
    intervalo_dias: v.intervalo_dias ?? null,
    inicio: v.inicio_local,
    termino: v.termino_local ?? null,
    tz: v.tz,
  };
}

/** Instante da primeira ocorrência, em ISO UTC: é o `scheduled_at` da linha. */
export function primeiraOcorrenciaIso(regra: RegraDeRecorrencia): string {
  return primeiraOcorrencia(regra).toISOString();
}

/** O horário precisa estar no futuro: agendar para o passado seria enviar agora sem ninguém pedir. */
export function horarioNoFuturo(scheduledAt: string, agora: Date = new Date()): boolean {
  return new Date(scheduledAt).getTime() > agora.getTime();
}

/**
 * `scheduled_at` de uma EDIÇÃO. Envio único: o horário escolhido, que precisa estar
 * no futuro. Série: a próxima ocorrência depois de agora. Uma série que já começou
 * tem o início no passado, e recalcular a partir dele recusaria editar até o texto.
 */
export function proximoScheduledAtDaEdicao(
  regra: RegraDeRecorrencia,
  agora: Date = new Date(),
): { ok: true; scheduledAt: string } | { ok: false; motivo: "horario_no_passado" | "serie_sem_proxima_ocorrencia" } {
  if (regra.recorrencia === "nenhuma") {
    const scheduledAt = primeiraOcorrenciaIso(regra);
    return horarioNoFuturo(scheduledAt, agora) ? { ok: true, scheduledAt } : { ok: false, motivo: "horario_no_passado" };
  }
  const proxima = proximaOcorrenciaDepois(regra, agora);
  return proxima ? { ok: true, scheduledAt: proxima.toISOString() } : { ok: false, motivo: "serie_sem_proxima_ocorrencia" };
}

export { motivoRegraInvalida };
