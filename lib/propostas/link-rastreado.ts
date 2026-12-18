/**
 * O LINK RASTREADO DA PROPOSTA (migration 9638) — as regras puras.
 *
 * A proposta continua saindo pelo WhatsApp como PDF. A legenda do documento
 * passa a levar um link curto (`/p/prp_…`) que entrega o MESMO PDF e conta
 * quem abriu. É o momento mais quente da venda: o cliente voltou à proposta.
 *
 * O que mora aqui não toca banco nem rede, para ser testável sozinho:
 *   - o token (só o hash vai para o banco, como o token de aviso do pagamento);
 *   - o resumo do visitante (HMAC, nunca o IP cru — LGPD);
 *   - quem é robô de pré-visualização (o WhatsApp abre o link para montar a
 *     prévia, e isso não é o cliente lendo);
 *   - a decisão de avisar o dono do negócio.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";

/** Prefixo do token: deixa o link reconhecível no log e casa o regex do proxy. */
export const PREFIXO_DO_TOKEN = "prp_";

/** 32 bytes em base64url = 43 caracteres. O proxy só deixa passar esta forma. */
export const FORMATO_DO_TOKEN = /^prp_[A-Za-z0-9_-]{43}$/;

/** Mesma pessoa abrindo de novo dentro desta janela conta uma vez só. */
export const JANELA_DA_MESMA_VISITA_MS = 30 * 60 * 1000;

/** "Abriu 3 vezes em 48 horas": o sinal que vira aviso para o dono do negócio. */
export const ABERTURAS_PARA_AVISAR = 3;
export const JANELA_DO_AVISO_MS = 48 * 60 * 60 * 1000;

/** Status em que o link entrega o PDF. Rascunho, cancelada e substituída, não. */
export const STATUS_QUE_ABREM = ["enviada", "aceita", "recusada", "vencida"] as const;

export function hashDoToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function novoTokenDoLink(): { token: string; hash: string } {
  const token = `${PREFIXO_DO_TOKEN}${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashDoToken(token) };
}

/** O endereço que vai na legenda. `base` é o `NEXT_PUBLIC_APP_URL` da instalação. */
export function urlDoLink(base: string, token: string): string {
  return `${base.replace(/\/+$/, "")}/p/${token}`;
}

/**
 * Resumo do visitante: HMAC de IP + navegador. Não identifica ninguém fora
 * desta instalação e não deixa recuperar o IP; só diz "é a mesma pessoa de
 * agora há pouco". Sem IP (proxy sem o cabeçalho) o navegador sozinho serve.
 */
export function resumoDoVisitante(segredo: string, ip: string | null, userAgent: string | null): string {
  return createHmac("sha256", `proposta-visitante:${segredo}`)
    .update(`${ip ?? ""}\n${userAgent ?? ""}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}

/**
 * Robôs que abrem o link sem ser o cliente: as prévias de mensageiro e rede
 * social (o próprio WhatsApp busca o link ao receber a mensagem) e buscadores.
 * Contar isso faria toda proposta "ser aberta" no segundo do envio.
 */
const ROBOS =
  /whatsapp|facebookexternalhit|facebot|meta-externalagent|telegrambot|twitterbot|slackbot|discordbot|linkedinbot|skypeuripreview|googlebot|bingbot|applebot|embedly|preview|crawler|spider|bot\b|headless/i;

export function ehRoboDePrevia(userAgent: string | null): boolean {
  if (!userAgent || userAgent.trim() === "") return true;
  return ROBOS.test(userAgent);
}

export interface SituacaoDasAberturas {
  /** Esta abertura foi contada (não é repetição da mesma visita). */
  contou: boolean;
  /** Total de aberturas contadas, já com esta. */
  total: number;
  /** Aberturas contadas nas últimas 48 horas, já com esta. */
  recentes: number;
  /** Já existe aviso aberto desta proposta na Central. */
  avisoAberto: boolean;
}

export interface DecisaoDaAbertura {
  /** Primeira vez que o cliente abre: vira linha na linha do tempo do negócio. */
  registrarPrimeira: boolean;
  /** Atingiu o limiar agora: aviso ao dono, linha do tempo e evento de automação. */
  avisarDono: boolean;
}

export function decidirAbertura(s: SituacaoDasAberturas): DecisaoDaAbertura {
  if (!s.contou) return { registrarPrimeira: false, avisarDono: false };
  return {
    registrarPrimeira: s.total === 1,
    avisarDono: s.recentes === ABERTURAS_PARA_AVISAR && !s.avisoAberto,
  };
}
