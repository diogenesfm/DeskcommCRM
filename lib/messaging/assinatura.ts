/**
 * Assinatura do emissor nas mensagens enviadas ao cliente (issue #2066).
 *
 * Quando uma mensagem é enviada ao WhatsApp, quem fala aparece em negrito na
 * linha de cima (`*Nome*\n`), com o texto logo abaixo — para o cliente saber
 * com quem está falando quando a conversa passa de um atendente para outro ou
 * para a IA.
 *
 * ## Config é OPT-IN, e só o `true` LIGA
 *
 * Moram em `organizations.settings.assinatura_mensagens`:
 *
 * ```json
 * {
 *   "assinatura_mensagens": {
 *     "humanos": true,
 *     "ia": true,
 *     "nome_ia": "Assistente Virtual",
 *     "por_agente": false
 *   }
 * }
 * ```
 *
 * Seguindo a régua da casa (ver `colegasPodemMexerNaAgendaLigado` em
 * `lib/schemas/settings.ts`), **só o booleano `true` liga**: ausente, `false`,
 * a string `"true"` ou qualquer lixo é desligado — e, sendo o default `{}`
 * (tudo desligado), toda organização que já existia antes ganha o recurso sem
 * comportamento novo até um admin ligar. É decisão deliberada: uma assinatura
 * automática que o operador não pediu seria a mesma classe de surpresa que
 * quem liga a feature não controla.
 *
 * `por_agente` (#3310) segue a mesma régua: desligado, a IA assina com
 * `nome_ia`, como sempre; ligado, assina com o nome de cada agente que enviou
 * (`nome_ia` vira a reserva). Decisão do dono (doc 191, opção B): o nome que o
 * operador escolheu não muda sozinho numa atualização.
 *
 * ## O que este módulo NÃO decide
 *
 * Este módulo é puro (não toca banco nem rede): a decisão de LER o settings,
 * resolver o nome do atendente (`nomesDosAtendentes`) e aplicar a assinatura
 * SÓ ao texto que vai ao canal (nunca ao `messages.body` gravado) é do
 * chamador — `app/api/v1/messages/_handler.ts`.
 */
import { z } from "zod";

export interface ConfigAssinatura {
  /** Assina as mensagens de atendentes humanos quando `true`. */
  humanos: boolean;
  /** Assina as mensagens da IA quando `true`. */
  ia: boolean;
  /** O nome configurável da IA (ex.: "Assistente Virtual" ou o nome do agente). */
  nomeIa: string;
  /** A IA assina com o nome de cada agente que enviou quando `true` (#3310). */
  porAgente: boolean;
  /**
   * O PRIMEIRO dos nomes alternativos, ou `null` quando não há nenhum. Fica para
   * quem só pergunta "a opção existe?"; a lista inteira está em `nomesAlternativos`.
   */
  nomeAlternativo: string | null;
  /**
   * Os nomes que o atendente pode usar numa conversa ("Assinar como…"), no lugar
   * do próprio, por `duracaoMin` minutos. Vazia = a opção não aparece.
   */
  nomesAlternativos: string[];
  /** Quanto tempo vale cada troca de nome, em minutos (um de `DURACOES_DA_TROCA_MIN`). */
  duracaoMin: number;
  /**
   * Quem pode trocar de nome: todo atendente, só gerente para cima, ou só as
   * pessoas escolhidas (`usuariosQueTrocam`). Administrador sempre pode.
   */
  quemTroca: QuemTroca;
  /** As pessoas autorizadas quando `quemTroca` é `"escolhidos"`. */
  usuariosQueTrocam: string[];
}

export type QuemTroca = "todos" | "gerentes" | "escolhidos";

/** Quanto tempo vale a troca de nome numa conversa, em minutos, quando a organização não escolheu. */
export const DURACAO_DA_ASSINATURA_TEMPORARIA_MIN = 60;

/** As durações que a tela oferece: de 15 minutos a 12 horas. */
export const DURACOES_DA_TROCA_MIN = [15, 30, 60, 120, 240, 480, 720] as const;

/** Teto de nomes alternativos por organização: o menu da conversa precisa caber na tela. */
export const LIMITE_DE_NOMES_ALTERNATIVOS = 10;

/**
 * A régua de UM nome: sem `*` nem quebra de linha, que desmontam a linha
 * `*Nome*\n` (o negrito sai torto e `semAssinatura` deixa de reconhecê-la).
 */
const NOME_VALIDO = /^[^*\r\n]+$/;

/** Limpa a lista gravada: só nomes válidos, sem repetir, até o teto. Nunca lança. */
function nomesLimpos(bruto: unknown): string[] {
  if (!Array.isArray(bruto)) return [];
  const vistos = new Set<string>();
  const nomes: string[] = [];
  for (const item of bruto) {
    if (typeof item !== "string") continue;
    const nome = item.trim();
    if (!nome || nome.length > 120 || !NOME_VALIDO.test(nome)) continue;
    const chave = nome.toLocaleLowerCase("pt-BR");
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    nomes.push(nome);
    if (nomes.length >= LIMITE_DE_NOMES_ALTERNATIVOS) break;
  }
  return nomes;
}

const assinaturaSchema = z
  .object({
    humanos: z.boolean().catch(false),
    ia: z.boolean().catch(false),
    nome_ia: z.string().trim().min(1).max(120).catch("Assistente Virtual"),
    por_agente: z.boolean().catch(false),
    nome_alternativo: z.string().trim().min(1).max(120).regex(/^[^*\r\n]+$/).nullable().optional().catch(null),
    nomes_alternativos: z.unknown().optional(),
    duracao_min: z.unknown().optional(),
    quem_troca: z.enum(["todos", "gerentes", "escolhidos"]).optional().catch(undefined),
    usuarios_que_trocam: z.array(z.uuid()).max(500).optional().catch(undefined),
  })
  .catch({ humanos: false, ia: false, nome_ia: "Assistente Virtual", por_agente: false, nome_alternativo: null });

/**
 * Lê a config de `organizations.settings`. Nunca lança: um jsonb torto não pode
 * derrubar um envio — degrada para o padrão (tudo desligado).
 *
 * Compatível com a gravação anterior a dez/2026, que tinha UM nome só
 * (`nome_alternativo`): sem a lista `nomes_alternativos`, aquele nome vira a lista.
 */
export function configAssinatura(settings: unknown): ConfigAssinatura {
  const raiz =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  const parsed = assinaturaSchema.parse(raiz?.assinatura_mensagens ?? {});
  const nomesAlternativos =
    parsed.nomes_alternativos !== undefined
      ? nomesLimpos(parsed.nomes_alternativos)
      : parsed.nome_alternativo
        ? [parsed.nome_alternativo]
        : [];
  const duracao = Number(parsed.duracao_min);
  return {
    humanos: parsed.humanos,
    ia: parsed.ia,
    nomeIa: parsed.nome_ia,
    porAgente: parsed.por_agente,
    nomeAlternativo: nomesAlternativos[0] ?? null,
    nomesAlternativos,
    duracaoMin: (DURACOES_DA_TROCA_MIN as readonly number[]).includes(duracao)
      ? duracao
      : DURACAO_DA_ASSINATURA_TEMPORARIA_MIN,
    quemTroca: parsed.quem_troca ?? "todos",
    usuariosQueTrocam: parsed.usuarios_que_trocam ?? [],
  };
}

/**
 * Esta pessoa pode usar o "Assinar como…"? Administrador sempre pode; os demais
 * seguem `quemTroca`. Papel abaixo de atendente nunca chega aqui (a rota já exige `agent`).
 */
export function podeTrocarDeNome(
  config: Pick<ConfigAssinatura, "quemTroca" | "usuariosQueTrocam">,
  pessoa: { userId: string; papel: string | null | undefined },
): boolean {
  if (pessoa.papel === "admin") return true;
  if (config.quemTroca === "gerentes") return pessoa.papel === "manager";
  if (config.quemTroca === "escolhidos") return config.usuariosQueTrocam.includes(pessoa.userId);
  return true;
}

/**
 * As "iniciais em maiúsculo" do relato: a primeira letra de cada palavra em
 * maiúscula, o resto como veio. Não usa o title-case do JS porque ele rebaixa
 * "da" / "de" / "do" — e o relato pede iniciais, não um título próprio.
 */
export function capitalizarIniciais(nome: string): string {
  return nome
    .split(/\s+/)
    .filter(Boolean)
    .map((palavra) => palavra.charAt(0).toUpperCase() + palavra.slice(1))
    .join(" ");
}

/**
 * A linha de assinatura em negrito (`*Nome*\n`) que abre o que vai ao canal,
 * ou `null` quando não há o que assinar (config desligada para esta origem, ou
 * — no humano — o nome não pôde ser resolvido).
 *
 * A origem cobre só humano e IA: automação e sistemas externos ficam de fora,
 * como o relato pede.
 */
export function linhaDeAssinatura(
  config: ConfigAssinatura,
  origem: "user" | "ai",
  nomeHumano?: string | null,
  /**
   * O nome do AGENTE que enviou (#3310) — só para a IA, só com `porAgente`
   * ligado, e só quando existe. Ausente/`null` = `nome_ia`, como antes.
   */
  nomeDoAgente?: string | null,
): string | null {
  if (origem === "ai") {
    if (!config.ia) return null;
    // Para a IA o relato não pede capitalização — o nome é o que a organização
    // configurou ("Assistente Virtual", o nome do agente, uma marca).
    return `*${config.porAgente ? nomeDaAssinaturaDaIA(config, nomeDoAgente) : config.nomeIa}*\n`;
  }
  if (!config.humanos) return null;
  const nome = nomeHumano?.trim();
  if (!nome) return null;
  return `*${capitalizarIniciais(nome)}*\n`;
}

/**
 * Aplica a linha de assinatura sobre o texto que sai ao canal. Com assinatura
 * ausente ou texto vazio/nulo devolve o texto como veio — uma mídia sem legenda
 * não ganha uma linha de nome solta.
 */
export function aplicarAssinatura(
  assinatura: string | null,
  texto: string | null | undefined,
): string | null | undefined {
  if (!assinatura || !texto) return texto;
  return assinatura + texto;
}

/**
 * O que a porta de Configurações aceita gravar. O nome da IA não leva `*` nem
 * quebra de linha: qualquer um dos dois desmonta a linha `*Nome*\n` — o
 * negrito sai torto para o cliente e `semAssinatura` deixa de reconhecê-la.
 */
export const assinaturaEntradaSchema = z
  .object({
    humanos: z.boolean(),
    ia: z.boolean(),
    nome_ia: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^*\r\n]+$/),
    /** Ausente = mantém o que está gravado (cliente da API anterior ao #3310). */
    por_agente: z.boolean().optional(),
    /** Legado (um nome só). Vazio/`null` desliga; ausente mantém o gravado. */
    nome_alternativo: z
      .string()
      .trim()
      .max(120)
      .regex(/^[^*\r\n]*$/)
      .nullable()
      .optional(),
    /** Os nomes do "Assinar como…". Lista vazia desliga; ausente mantém o gravado. */
    nomes_alternativos: z
      .array(z.string().trim().min(1).max(120).regex(/^[^*\r\n]+$/))
      .max(LIMITE_DE_NOMES_ALTERNATIVOS)
      .optional(),
    /** Minutos que cada troca vale. Ausente mantém o gravado. */
    duracao_min: z
      .number()
      .int()
      .refine((n) => (DURACOES_DA_TROCA_MIN as readonly number[]).includes(n))
      .optional(),
    /** Quem pode trocar de nome. Ausente mantém o gravado. */
    quem_troca: z.enum(["todos", "gerentes", "escolhidos"]).optional(),
    /** As pessoas autorizadas com `quem_troca = "escolhidos"`. Ausente mantém o gravado. */
    usuarios_que_trocam: z.array(z.uuid()).max(500).optional(),
  })
  .strict();

const LINHA_DE_ASSINATURA = /^\*[^*\n]+\*\n/;

/**
 * O nome com que a IA assina quando `por_agente` está ligado (#3310).
 *
 * **O do AGENTE que enviou, e `nome_ia` como RESERVA.** `nome_ia` é um nome só
 * para a organização: numa conta com dois agentes no mesmo número (roteador de
 * intenção) o cliente lia o nome da agente A numa mensagem que a agente B
 * escreveu — e a conversa seguia com outra pessoa. A reserva vale para a
 * mensagem SEM agente (aviso do sistema, automação) e para quando a leitura do
 * nome falha; assinatura genérica é melhor que assinatura nenhuma, e muito
 * melhor que a errada.
 *
 * O nome do agente passa pela MESMA régua do `nome_ia` (`assinaturaEntradaSchema`):
 * `*` ou quebra de linha desmontam a linha `*Nome*\n` — o negrito sai torto para
 * o cliente e `semAssinatura` deixa de reconhecê-la na guarda de eco. A régua do
 * cadastro não alcança o nome do agente, então ela é aplicada na hora de assinar.
 */
export function nomeDaAssinaturaDaIA(
  config: ConfigAssinatura,
  nomeDoAgente?: string | null,
): string {
  const doAgente = nomeDoAgente?.trim();
  if (!doAgente || NOME_QUE_DESMONTA_A_LINHA.test(doAgente)) return config.nomeIa;
  return doAgente;
}

/** `*` ou quebra de linha: qualquer um dos dois atrapalha a linha `*Nome*\n`. */
const NOME_QUE_DESMONTA_A_LINHA = /[*\r\n]/;

/**
 * O texto sem a linha de assinatura do começo, se houver. Quem precisa é a
 * guarda de eco da ingestão do canal: o eco devolve o que SAIU
 * (`*Nome*\ntexto`), e `messages.body` guarda só `texto`.
 */
export function semAssinatura(texto: string): string {
  return texto.replace(LINHA_DE_ASSINATURA, "");
}
