/**
 * O andamento da sincronização da coexistência, em
 * `channel_sessions.metadata.meta_sincronizacao`.
 *
 * Escrita em UMA instrução SQL, e não ler-mudar-gravar: a conexão, o cron e a
 * saúde do canal mexem no mesmo `metadata`, e o último a gravar apagaria o dos
 * outros. Nunca lança: o andamento é informação de tela, e perdê-lo não pode
 * derrubar a conexão nem a importação.
 */
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { logger } from "@/lib/logger";

export const CHAVE_DA_SINCRONIZACAO = "meta_sincronizacao";

export interface EstadoDaSincronizacao {
  contatos_aceito_em?: string | null;
  contatos_erro?: string | null;
  historico_aceito_em?: string | null;
  historico_erro?: string | null;
  /** 0 a 100, informado pela Meta. */
  progresso?: number;
  mensagens?: number;
  /** O dono do número não quis compartilhar o histórico. */
  historico_recusado_em?: string | null;
  historico_concluido_em?: string | null;
  ultimo_em?: string | null;
}

export interface MudancaDoEstado {
  /** Uma conexão nova começa do zero. */
  zerar?: boolean;
  campos?: Omit<EstadoDaSincronizacao, "progresso" | "mensagens">;
  /** Nunca anda para trás: as partes chegam fora de ordem. */
  progresso?: number | null;
  somarMensagens?: number;
}

const SQL = `
update public.channel_sessions s
   set metadata = jsonb_set(
         coalesce(s.metadata, '{}'::jsonb),
         '{${CHAVE_DA_SINCRONIZACAO}}',
         a.atual || $4::jsonb || jsonb_build_object(
           'progresso', greatest(coalesce((a.atual ->> 'progresso')::numeric, 0), $5::numeric),
           'mensagens', coalesce((a.atual ->> 'mensagens')::bigint, 0) + $6::bigint
         )
       )
  from (
    select id,
           case when $3::boolean then '{}'::jsonb
                else coalesce(metadata -> '${CHAVE_DA_SINCRONIZACAO}', '{}'::jsonb) end as atual
      from public.channel_sessions
     where id = $1 and organization_id = $2
       for update
  ) a
 where s.id = a.id`;

export async function gravarEstadoDaSincronizacao(
  alvo: { organizationId: string; channelSessionId: string },
  mudanca: MudancaDoEstado,
): Promise<boolean> {
  try {
    const r = await getRequestPool().query(SQL, [
      alvo.channelSessionId,
      alvo.organizationId,
      mudanca.zerar === true,
      JSON.stringify(mudanca.campos ?? {}),
      mudanca.progresso ?? 0,
      mudanca.somarMensagens ?? 0,
    ]);
    return (r.rowCount ?? 0) > 0;
  } catch (err) {
    logger.warn("[meta.sincronizacao] o andamento não foi gravado", {
      channel_session_id: alvo.channelSessionId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return false;
  }
}

/** O estado como a tela o lê. `null` = nunca houve pedido neste canal. */
export function lerEstadoDaSincronizacao(metadata: unknown): EstadoDaSincronizacao | null {
  const v = (metadata as Record<string, unknown> | null | undefined)?.[CHAVE_DA_SINCRONIZACAO];
  return v && typeof v === "object" && !Array.isArray(v) ? (v as EstadoDaSincronizacao) : null;
}
