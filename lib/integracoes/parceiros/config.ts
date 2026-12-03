/**
 * Programa de Parceiros — a configuração, lida do ambiente.
 *
 * A organização e a conexão de WhatsApp vêm SÓ daqui, nunca do corpo do pedido
 * (doutrina multi-tenant: quem bypassa a RLS resolve a organização de fonte
 * confiável). Faltando qualquer peça, a integração fica desligada.
 */
import { createHash, timingSafeEqual } from "node:crypto";

import { env } from "@/lib/env";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TAMANHO_MINIMO_DO_TOKEN = 32;

export interface ConfigDosParceiros {
  token: string;
  organizationId: string;
  channelSessionId: string;
}

export interface ConfigDosEventos {
  organizationId: string;
  channelSessionId: string;
  url: string;
  token: string;
}

type Fonte = Partial<
  Record<
    | "PARCEIROS_TOKEN"
    | "PARCEIROS_ORGANIZATION_ID"
    | "PARCEIROS_CHANNEL_SESSION_ID"
    | "CRM_TOKEN_PARCEIROS"
    | "PARCEIROS_EVENTOS_URL",
    string | undefined
  >
>;

function base(fonte: Fonte): { organizationId: string; channelSessionId: string } | null {
  const organizationId = (fonte.PARCEIROS_ORGANIZATION_ID ?? "").trim();
  const channelSessionId = (fonte.PARCEIROS_CHANNEL_SESSION_ID ?? "").trim();
  if (!UUID.test(organizationId) || !UUID.test(channelSessionId)) return null;
  return { organizationId, channelSessionId };
}

/**
 * A captura do código de indicação só precisa saber QUAL organização e QUAL
 * número: não depende de token, porque não fala com o sistema de Parceiros.
 */
export function configDaCaptura(fonte: Fonte = env): { organizationId: string; channelSessionId: string } | null {
  return base(fonte);
}

/** Configuração do recebimento de pedidos de envio. `null` = desligado. */
export function configDosParceiros(fonte: Fonte = env): ConfigDosParceiros | null {
  const b = base(fonte);
  const token = (fonte.PARCEIROS_TOKEN ?? "").trim();
  if (!b || token.length < TAMANHO_MINIMO_DO_TOKEN) return null;
  return { ...b, token };
}

/** Configuração dos avisos de etapa ao Parceiros. `null` = desligado. */
export function configDosEventos(fonte: Fonte = env): ConfigDosEventos | null {
  const b = base(fonte);
  const url = (fonte.PARCEIROS_EVENTOS_URL ?? "").trim();
  const token = (fonte.CRM_TOKEN_PARCEIROS ?? "").trim();
  if (!b || !token || !/^https:\/\//i.test(url)) return null;
  return { ...b, url, token };
}

/**
 * Confere o `Authorization: Bearer <token>` em tempo constante. Os dois lados
 * passam por SHA-256 antes da comparação, para o tamanho não vazar.
 */
export function tokenConfere(cabecalho: string | null, esperado: string): boolean {
  if (!cabecalho) return false;
  const achado = /^Bearer\s+(.+)$/i.exec(cabecalho.trim());
  if (!achado?.[1]) return false;
  const a = createHash("sha256").update(achado[1].trim()).digest();
  const b = createHash("sha256").update(esperado).digest();
  return timingSafeEqual(a, b);
}
