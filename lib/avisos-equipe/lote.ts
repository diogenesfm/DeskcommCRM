/**
 * Aviso em lote (docs/specs/avisos-e-relatorios-da-equipe.md, seção 2): uma
 * mensagem para várias pessoas da equipe, cada uma na própria conversa.
 *
 * Regras puras, sem banco, para o teste cobrir sem subir nada:
 * - `{nome}` vira o primeiro nome de cada pessoa;
 * - os envios do lote saem ESPAÇADOS (de um a três minutos entre um e outro,
 *   sorteado), para o número não mandar a mesma coisa para dez pessoas no
 *   mesmo segundo nem num ritmo fixo de robô;
 * - o anexo, quando há, precisa estar na pasta de avisos da própria empresa.
 */
import { z } from "zod";
import { criarAgendamentoSchema } from "@/lib/agendamento-mensagem/schema";

export const TIPOS_DE_MIDIA_DO_AVISO = ["image", "video", "audio", "document"] as const;
export type TipoDeMidiaDoAviso = (typeof TIPOS_DE_MIDIA_DO_AVISO)[number];

export const MAX_DESTINATARIOS = 50;
/** Minutos entre um destinatário e o seguinte: no mínimo `ESPACO_MIN`, mais um sorteio de até `ESPACO_EXTRA_MAX`. */
export const ESPACO_MIN = 1;
export const ESPACO_EXTRA_MAX = 2;
/** Opções de variação de horário oferecidas na tela, em minutos. */
export const VARIACOES_MIN = [0, 5, 10, 20, 30] as const;

export const midiaDoAvisoSchema = z.object({
  path: z.string().min(1).max(512),
  tipo: z.enum(TIPOS_DE_MIDIA_DO_AVISO),
  mime: z.string().min(1).max(160),
  nome: z.string().min(1).max(255).nullable().optional(),
  tamanho: z.number().int().positive().max(100 * 1024 * 1024),
  como_voz: z.boolean().default(false),
});
export type MidiaDoAviso = z.infer<typeof midiaDoAvisoSchema>;

/**
 * O corpo do agendamento comum, sem a conversa (o lote abre uma por pessoa) e
 * com o texto opcional quando há anexo.
 */
export const criarAvisoSchema = z
  .object({
    membros: z.array(z.uuid()).min(1, "sem_destinatarios").max(MAX_DESTINATARIOS),
    body: z.string().trim().max(4096).default(""),
    midia: midiaDoAvisoSchema.nullable().optional(),
    // A régua de data e repetição é a MESMA do agendamento da conversa.
    recorrencia: criarAgendamentoSchema.shape.recorrencia,
    intervalo_dias: criarAgendamentoSchema.shape.intervalo_dias,
    inicio_local: criarAgendamentoSchema.shape.inicio_local,
    termino_local: criarAgendamentoSchema.shape.termino_local,
    tz: criarAgendamentoSchema.shape.tz,
    se_desconectado: criarAgendamentoSchema.shape.se_desconectado,
    channel_session_id: z.uuid().optional(),
    // Cada envio sai num minuto sorteado entre o horário e `variacao_min` depois
    // (`lib/agendamento-mensagem/variacao.ts`).
    variacao_min: z.number().int().min(0).max(60).default(0),
  })
  .refine((v) => v.body.length > 0 || !!v.midia, { message: "mensagem_vazia", path: ["body"] })
  .refine((v) => !v.midia?.como_voz || v.midia.tipo === "audio", { message: "voz_so_em_audio", path: ["midia"] })
  // Áudio sai como mensagem de voz (`sendVoice`), que no WhatsApp não tem legenda:
  // texto junto se perderia em silêncio, então é recusado aqui.
  .refine((v) => !(v.midia?.tipo === "audio" && v.body.length > 0), { message: "audio_sem_texto", path: ["body"] });

export type CriarAvisoInput = z.infer<typeof criarAvisoSchema>;

/** O anexo é da pasta de avisos desta empresa? (o banco confere de novo) */
export function midiaDaEmpresa(path: string, organizationId: string): boolean {
  return path.startsWith(`${organizationId}/avisos/`) && !path.includes("..") && !path.includes("//");
}

export function primeiroNome(nome: string): string {
  return nome.trim().split(/\s+/)[0] ?? nome.trim();
}

/** `{nome}` → primeiro nome. Só essa variável existe; o resto fica como está. */
export function personalizar(texto: string, nome: string): string {
  return texto.replace(/\{nome\}/gi, primeiroNome(nome));
}

/**
 * O início de cada destinatário: o primeiro no horário marcado e cada seguinte
 * `ESPACO_MIN` minuto(s) depois do anterior. O deslocamento é na HORA DE PAREDE
 * (`YYYY-MM-DDTHH:mm`), e não no instante, para valer em TODAS as ocorrências de
 * uma série: a repetição recalcula o horário a partir do `inicio_local` da linha.
 */
export function inicioDeslocado(inicioLocal: string, minutos: number): string {
  const [a = 0, m = 1, d = 1, h = 0, min = 0] = (inicioLocal.match(/\d+/g) ?? []).map(Number);
  const t = new Date(Date.UTC(a, m - 1, d, h, min) + minutos * 60_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`;
}

export function iniciosDoLote(inicioLocal: string, quantidade: number, sortear: () => number = Math.random): string[] {
  const inicios: string[] = [];
  let deslocamento = 0;
  for (let i = 0; i < quantidade; i++) {
    if (i > 0) deslocamento += ESPACO_MIN + Math.min(ESPACO_EXTRA_MAX, Math.floor(sortear() * (ESPACO_EXTRA_MAX + 1)));
    inicios.push(inicioDeslocado(inicioLocal, deslocamento));
  }
  return inicios;
}

/** O caminho do anexo dentro da conversa, na hora do envio (o envio só aceita a pasta da conversa). */
export function caminhoNaConversa(organizationId: string, conversationId: string, idDaMensagem: string, origem: string): string {
  const ext = origem.includes(".") ? origem.slice(origem.lastIndexOf(".") + 1).toLowerCase() : "bin";
  return `${organizationId}/${conversationId}/out-aviso-${idDaMensagem}.${/^[a-z0-9]{1,8}$/.test(ext) ? ext : "bin"}`;
}
