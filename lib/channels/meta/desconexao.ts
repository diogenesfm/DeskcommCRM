/**
 * O que o CRM faz quando a Meta avisa que a conta mudou (`account_update`).
 *
 * Sem isto o canal seguia "Conectado" na tela depois de a Meta o desligar, e só
 * o envio falhava. A marca fica no `metadata` e o cron de saúde a respeita: a
 * pergunta dele à Meta pode responder bem por um tempo e traria o verde de volta.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { nomeDoCanal } from "@/lib/channels/estado";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { idiomaDoAviso } from "@/lib/i18n/idioma-do-aviso";
import { logger } from "@/lib/logger";

import { resolverSaudeDaConexaoRemovida, sincronizarSaudeDaConexao } from "../health";
import {
  CHAVE_DA_CONEXAO,
  CHAVE_DA_DESCONEXAO,
  lerDesconexaoDaMeta,
  MOTIVO_DESCONECTADO_PELA_META,
  type DesconexaoDaMeta,
} from "../motivo-desconexao-da-meta";
import type { MetaWebhookSession } from "./session";
import type { AccountUpdateEvent } from "./webhook";

const DESLIGOU = new Set(["PARTNER_REMOVED", "ACCOUNT_OFFBOARDED"]);
const VOLTOU = "ACCOUNT_RECONNECTED";

interface Canal {
  id: string;
  organization_id: string;
  status: string | null;
  status_reason: string | null;
  display_name: string | null;
  phone_number: string | null;
  metadata: Record<string, unknown> | null;
}

async function lerCanal(admin: SupabaseClient, sessao: { id: string; organizationId: string }): Promise<Canal> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id, organization_id, status, status_reason, display_name, phone_number, metadata")
    .eq("id", sessao.id)
    .eq("organization_id", sessao.organizationId)
    .maybeSingle();
  if (error || !data) throw new Error(`canal: ${error?.message ?? "não encontrado"}`);
  return data as Canal;
}

/**
 * Numa instrução só: o cron do histórico escreve no mesmo `metadata`, e
 * ler-mudar-gravar apagaria o andamento dele. `$5` nulo tira a marca.
 */
const SQL = `
update public.channel_sessions
   set status = $3,
       status_reason = $4,
       last_status_change_at = now(),
       metadata = case when $5::jsonb is null
                       then coalesce(metadata, '{}'::jsonb) - '${CHAVE_DA_DESCONEXAO}'
                       else jsonb_set(coalesce(metadata, '{}'::jsonb), '{${CHAVE_DA_DESCONEXAO}}', $5::jsonb) end
 where id = $1 and organization_id = $2`;

async function gravar(canal: Canal, marca: DesconexaoDaMeta | null): Promise<void> {
  await getRequestPool().query(SQL, [
    canal.id,
    canal.organization_id,
    marca ? "FAILED" : "WORKING",
    marca ? MOTIVO_DESCONECTADO_PELA_META : null,
    marca ? JSON.stringify(marca) : null,
  ]);
}

/** O evento é anterior a `desde`? A Meta reentrega por dias. Sem hora, vale. */
function anterior(e: AccountUpdateEvent, desde: unknown): boolean {
  const ms = typeof desde === "string" ? Date.parse(desde) : Number.NaN;
  // `entry.time` tem precisão de segundo.
  return e.quando !== null && Number.isFinite(ms) && e.quando + 1000 <= ms;
}

/** Nunca lança. `falhou` vira 5xx em quem chama: este aviso só vem uma vez. */
export async function aplicarAccountUpdate(
  admin: SupabaseClient,
  sessao: MetaWebhookSession,
  e: AccountUpdateEvent,
): Promise<"desconectado" | "reconectado" | "ignorado" | "falhou"> {
  try {
    if (DESLIGOU.has(e.event)) {
      const canal = await lerCanal(admin, sessao);
      if (anterior(e, canal.metadata?.[CHAVE_DA_CONEXAO])) return "ignorado";
      const marca = lerDesconexaoDaMeta(canal.metadata);
      await gravar(canal, {
        // Os dois eventos chegam juntos, e só um traz o motivo.
        motivo: e.motivo ?? marca?.motivo ?? null,
        por: e.por ?? marca?.por ?? null,
        em: marca?.em ?? new Date(e.quando ?? Date.now()).toISOString(),
      });
      await sincronizarSaudeDaConexao(
        admin,
        canal,
        { reachable: true, status: "FAILED", detail: MOTIVO_DESCONECTADO_PELA_META },
        nomeDoCanal(canal),
        "empurrao",
        await idiomaDoAviso(admin, sessao.organizationId),
      );
      return "desconectado";
    }
    if (e.event === VOLTOU) {
      const marca = lerDesconexaoDaMeta((await lerCanal(admin, sessao)).metadata);
      if (marca && anterior(e, marca.em)) return "ignorado";
      const limpou = await limparDesconexaoDaMeta(admin, sessao);
      return limpou ? "reconectado" : "ignorado";
    }
    return "ignorado";
  } catch (err) {
    logger.error("[meta.conta] mudança da conta não aplicada", {
      channel_session_id: sessao.id,
      evento: e.event,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return "falhou";
  }
}

/** O número voltou (a Meta avisou, ou alguém conectou de novo): some a marca e o aviso. */
export async function limparDesconexaoDaMeta(
  admin: SupabaseClient,
  sessao: { id: string; organizationId: string },
): Promise<boolean> {
  const canal = await lerCanal(admin, sessao);
  if (!lerDesconexaoDaMeta(canal.metadata)) return false;
  await gravar(canal, null);
  await resolverSaudeDaConexaoRemovida(admin, canal);
  return true;
}
