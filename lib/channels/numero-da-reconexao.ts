/**
 * RECONEXÃO QUE CONFERE O NÚMERO (docs/specs/permissoes-por-cargo.md,
 * "Reconectar e adicionar canal").
 *
 * Reconectar é para todos os cargos; conectar um número NOVO não é. Sem esta
 * conferência, quem só pode reconectar trocaria o número de uma conexão lendo o
 * QR com outro celular. Quando a sessão volta a `WORKING` com um número
 * (`me.id`) diferente do gravado, o CRM desfaz a ligação nova (logout no
 * transporte; a antiga já tinha caído, nada se perde), deixa a conexão parada
 * com o motivo `numero_diferente` e audita. O cartão mostra a frase de
 * `MENSAGEM_OUTRO_NUMERO`.
 *
 * Conexão que nunca teve número fica fora (é conexão nova, e criá-la já exige
 * "Adicionar canal"). Sem o serviço do WhatsApp configurado, não há o que
 * conferir.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { getWahaClient, type WahaClient } from "@/lib/waha/client";

import { MOTIVO_OUTRO_NUMERO } from "./motivo-outro-numero";

export { MOTIVO_OUTRO_NUMERO };
export const MENSAGEM_OUTRO_NUMERO =
  "Este QR code foi lido por outro número. Para conectar um número novo, peça a um Gerente ou Administrador.";

export type ConferenciaDoNumero = "mesmo" | "diferente" | "sem_referencia";

/** Só os dígitos; número brasileiro de celular sem o nono dígito, para comparar com e sem ele. */
function normalizar(bruto: string): string {
  const digitos = bruto.replace(/@.*/, "").replace(/\D/g, "");
  if (digitos.length === 13 && digitos.startsWith("55") && digitos[4] === "9") {
    return digitos.slice(0, 4) + digitos.slice(5);
  }
  return digitos;
}

export function mesmoNumero(gravado: string | null, conectado: string | null): ConferenciaDoNumero {
  const a = gravado ? normalizar(gravado) : "";
  const b = conectado ? normalizar(conectado) : "";
  if (!a || !b) return "sem_referencia";
  return a === b ? "mesmo" : "diferente";
}

type Transporte = Pick<WahaClient, "getVerifiedSession" | "logoutSession">;

interface CanalDaConferencia {
  id: string;
  provider: string | null;
  waha_session_name: string | null;
  phone_number: string | null;
  troca_de_numero_liberada_ate?: string | null;
}

/**
 * Quem pode adicionar canal abriu o QR (ou o código, ou a reconexão) há pouco:
 * outro aparelho nesta conexão é troca pedida, não engano (lib/permissoes/exigir.ts).
 */
export function trocaLiberada(canal: { troca_de_numero_liberada_ate?: string | null } | null, agora = Date.now()): boolean {
  const ate = canal?.troca_de_numero_liberada_ate ? Date.parse(canal.troca_de_numero_liberada_ate) : Number.NaN;
  return Number.isFinite(ate) && ate > agora;
}

async function lerCanal(admin: SupabaseClient, org: string, canalId: string): Promise<CanalDaConferencia | null> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id, provider, waha_session_name, phone_number, troca_de_numero_liberada_ate")
    .eq("organization_id", org)
    .eq("id", canalId)
    .maybeSingle();
  if (error) throw new Error(`leitura do canal falhou: ${error.message}`);
  return (data as CanalDaConferencia | null) ?? null;
}

/**
 * Desfaz a ligação de outro número: logout no transporte, conexão parada com o
 * motivo e auditoria. Usada pelo consumidor do evento e pela checagem de saúde.
 */
export async function recusarOutroNumero(
  admin: SupabaseClient,
  waha: Transporte,
  alvo: { organizationId: string; canalId: string; sessao: string; gravado: string | null; conectado: string | null },
): Promise<void> {
  await waha.logoutSession(alvo.sessao);
  await admin
    .from("channel_sessions")
    .update({ status: "STOPPED", status_reason: MOTIVO_OUTRO_NUMERO, last_status_change_at: new Date().toISOString() })
    .eq("organization_id", alvo.organizationId)
    .eq("id", alvo.canalId);
  void audit({
    action: "channel.reconnect_refused_other_number",
    actorUserId: null,
    organizationId: alvo.organizationId,
    resourceType: "channel_session",
    resourceId: alvo.canalId,
    metadata: { numero_gravado: alvo.gravado, numero_lido: alvo.conectado },
  });
}

/**
 * Confere o número ao vivo de uma conexão (para quem não deve agir sobre uma
 * conexão que talvez esteja ligada ao número errado, como a fila ao reconectar).
 * Lança se o transporte falhar: quem chama tenta de novo.
 */
export async function conferirNumeroDaConexao(
  admin: SupabaseClient,
  waha: Transporte | null,
  org: string,
  canalId: string,
): Promise<ConferenciaDoNumero> {
  if (!waha) return "sem_referencia";
  const canal = await lerCanal(admin, org, canalId);
  if (!canal || canal.provider !== "waha" || !canal.waha_session_name || !canal.phone_number) return "sem_referencia";
  if (trocaLiberada(canal)) return "sem_referencia";
  return mesmoNumero(canal.phone_number, numeroQueValeAgora(await waha.getVerifiedSession(canal.waha_session_name)));
}

/**
 * O número da sessão só vale com ela FUNCIONANDO: caída, o transporte serve o
 * `me` do último pareamento (medição em `numero-observado.ts`). Fora de
 * WORKING não há o que julgar, e o logout é irreversível.
 */
export function numeroQueValeAgora(remoto: { status?: string | null; me?: { id?: unknown } | null } | null): string | null {
  if ((remoto?.status ?? "").toUpperCase() !== "WORKING") return null;
  return typeof remoto?.me?.id === "string" ? remoto.me.id : null;
}

/** A mesma conferência, com o transporte da instalação (para quem fica fora de `lib/channels`). */
export async function conferirNumeroAoVivo(admin: SupabaseClient, org: string, canalId: string): Promise<ConferenciaDoNumero> {
  return conferirNumeroDaConexao(admin, getWahaClient(), org, canalId);
}

/** A janela de troca gravada nesta conexão. Erro de leitura mantém a trava. */
export async function trocaLiberadaNaConexao(admin: SupabaseClient, org: string, canalId: string): Promise<boolean> {
  try {
    return trocaLiberada(await lerCanal(admin, org, canalId));
  } catch {
    return false;
  }
}

export { lerCanal as lerCanalDaConferencia };
