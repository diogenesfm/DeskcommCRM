/**
 * Programa de Parceiros — as regras puras (sem banco, sem rede).
 *
 * Contrato combinado com o sistema de Parceiros da Clínica Elementus:
 * docs/specs/integracao-parceiros.md. Tudo aqui é testável sem mock:
 * telefone, horário de envio e o código de indicação na primeira mensagem.
 */

export const ETIQUETA_DO_PROGRAMA = "Programa de Parceiros";

/** Chave em `contacts.custom_fields` onde o código lido na primeira mensagem fica. */
export const CAMPO_DO_CODIGO = "parceiros_codigo";
export const CAMPO_DO_TIPO_DO_CODIGO = "parceiros_codigo_tipo";

export const ORIGENS_DO_PEDIDO = [
  "lembrete_voucher",
  "circulo_boas_vindas",
  "circulo_amigo_agendou",
  "circulo_amigo_veio",
  "circulo_beneficio_vencendo",
  "circulo_novo_nivel",
  "convite_profissional",
] as const;

// ─── Telefone ───────────────────────────────────────────────────────────────

/**
 * O contrato manda "DDD + número, sem 55" (10 ou 11 dígitos). Aceita a mesma
 * coisa com máscara, e com o 55 na frente, porque esse é o erro mais provável de
 * quem integra; recusa o resto. Devolve só os dígitos sem o 55, ou `null`.
 */
export function normalizarTelefoneDoPedido(bruto: string): string | null {
  let digitos = bruto.replace(/\D/g, "");
  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith("55")) {
    digitos = digitos.slice(2);
  }
  if (digitos.length !== 10 && digitos.length !== 11) return null;
  // DDD brasileiro: 11 a 99, sem zero no começo.
  const ddd = Number(digitos.slice(0, 2));
  if (ddd < 11) return null;
  // Celular de 11 dígitos começa com 9 depois do DDD.
  if (digitos.length === 11 && digitos[2] !== "9") return null;
  return digitos;
}

/** O formato que o CRM grava (`+55` + DDD + número). */
export function telefoneParaOCrm(telefoneDoPedido: string): string {
  return `+55${telefoneDoPedido}`;
}

/** O caminho de volta: do telefone do contato para "DDD + número, sem 55". */
export function telefoneParaOParceiros(telefoneDoCrm: string | null | undefined): string | null {
  if (!telefoneDoCrm) return null;
  return normalizarTelefoneDoPedido(telefoneDoCrm);
}

// ─── Horário de envio ───────────────────────────────────────────────────────

/** Mensagens do programa só saem das 8h às 21h, horário de Brasília. */
export const HORA_DE_ABERTURA = 8;
export const HORA_DE_FECHAMENTO = 21;
const FUSO = "America/Sao_Paulo";

function partesEmBrasilia(agora: Date): { ano: string; mes: string; dia: string; hora: number } {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(agora);
  const valor = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "";
  return { ano: valor("year"), mes: valor("month"), dia: valor("day"), hora: Number(valor("hour")) };
}

export function dentroDoHorarioDeEnvio(agora: Date): boolean {
  const { hora } = partesEmBrasilia(agora);
  return hora >= HORA_DE_ABERTURA && hora < HORA_DE_FECHAMENTO;
}

/**
 * A próxima abertura (8h em Brasília) a partir de `agora`: hoje, se ainda não
 * deu 8h; amanhã, se já passou das 21h. Brasília não tem horário de verão desde
 * 2019, então o fuso é fixo em -03:00.
 */
export function proximaAbertura(agora: Date): Date {
  const { ano, mes, dia, hora } = partesEmBrasilia(agora);
  const hojeAs8 = new Date(`${ano}-${mes}-${dia}T0${HORA_DE_ABERTURA}:00:00-03:00`);
  if (hora < HORA_DE_ABERTURA) return hojeAs8;
  return new Date(hojeAs8.getTime() + 24 * 60 * 60 * 1000);
}

// ─── Código de indicação na primeira mensagem ───────────────────────────────

export type TipoDoCodigo = "voucher" | "paciente" | "parceiro";

export interface CodigoDeIndicacao {
  tipo: TipoDoCodigo;
  codigo: string;
}

/**
 * A ordem importa: voucher e paciente têm prefixo fixo e são conferidos antes do
 * formato genérico de parceiro (três letras, hífen, três dígitos), que também
 * casaria com "PAC-123".
 */
const PADROES: ReadonlyArray<{ tipo: TipoDoCodigo; regex: RegExp }> = [
  { tipo: "voucher", regex: /(?<![A-Z0-9])ELX-[A-Z0-9]{6}(?![A-Z0-9])/u },
  { tipo: "paciente", regex: /(?<![A-Z0-9])PAC-[A-Z0-9]{5}(?![A-Z0-9])/u },
  { tipo: "parceiro", regex: /(?<![A-Z0-9])[A-Z]{3}-[0-9]{3}(?![A-Z0-9])/u },
];

/**
 * Lê o código de indicação da mensagem pronta que o link do parceiro abre no
 * WhatsApp ("Olá, vim pela indicação UBR-001"). O cliente pode ter digitado em
 * minúsculas; o código volta sempre em maiúsculas. Sem código, `null`.
 */
export function extrairCodigoDeIndicacao(texto: string | null | undefined): CodigoDeIndicacao | null {
  if (!texto) return null;
  const maiusculo = texto.toUpperCase();
  for (const { tipo, regex } of PADROES) {
    const achado = regex.exec(maiusculo);
    if (achado) return { tipo, codigo: achado[0] };
  }
  return null;
}

// ─── Avisos de etapa ────────────────────────────────────────────────────────

export type TipoDoEvento = "contato" | "agendou" | "compareceu" | "fechou" | "perdido";

/** Só o primeiro nome vai ao Parceiros (minimização, LGPD). */
export function primeiroNome(nome: string | null | undefined): string | null {
  const limpo = (nome ?? "").trim();
  if (!limpo) return null;
  return limpo.split(/\s+/u)[0] ?? null;
}

/** Data ISO com o fuso de Brasília (`2026-12-02T14:30:00-03:00`), como o contrato pede. */
export function dataComFuso(instante: Date): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instante);
  const v = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "00";
  return `${v("year")}-${v("month")}-${v("day")}T${v("hour")}:${v("minute")}:${v("second")}-03:00`;
}

/**
 * Espera crescente das novas tentativas: 1, 2, 4, 8… minutos, com teto de 6
 * horas. Depois de `MAXIMO_DE_TENTATIVAS` o aviso desiste e fica registrado.
 */
export const MAXIMO_DE_TENTATIVAS = 15;
export function esperaDaTentativa(tentativa: number): number {
  const minutos = Math.min(2 ** Math.max(0, tentativa - 1), 360);
  return minutos * 60_000;
}
