/**
 * A legenda do PDF da proposta com o link rastreado (migration 9638).
 *
 * Gera um token novo a cada envio (o reenvio troca o hash, e o link antigo
 * deixa de abrir), grava só o hash em `crm_proposal_links` e devolve o texto da
 * legenda. Devolve `null` quando não deu para gravar o link: quem chama manda o
 * PDF sem legenda, como antes, e o envio nunca para por causa disto.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";
import { traduzir } from "@/lib/i18n/dicionario";
import { preencher } from "@/lib/i18n/idioma-do-aviso";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { novoTokenDoLink, urlDoLink } from "./link-rastreado";

export interface PedidoDaLegenda {
  orgId: string;
  propostaId: string;
  numero: number;
  ano: number;
  idioma?: string | null;
}

export function textoDaLegenda(numero: number, ano: number, url: string, idioma?: string | null): string {
  return preencher(
    traduzir("Proposta {numero}. Se preferir, abra também por este link: {link}", normalizarIdioma(idioma ?? null)),
    { numero: `${String(numero).padStart(4, "0")}/${ano}`, link: url },
  );
}

export async function legendaComLinkRastreado(
  admin: SupabaseClient,
  pedido: PedidoDaLegenda,
  base: string = env.NEXT_PUBLIC_APP_URL,
): Promise<string | null> {
  try {
    const { token, hash } = novoTokenDoLink();
    const { error } = await admin.from("crm_proposal_links").upsert(
      {
        proposal_id: pedido.propostaId,
        organization_id: pedido.orgId,
        token_hash: hash,
        created_at: new Date().toISOString(),
      },
      { onConflict: "proposal_id" },
    );
    if (error) {
      logger.warn("[proposta.link] link rastreado não foi gravado; a proposta sai sem ele", {
        proposal_id: pedido.propostaId,
        error: error.message,
      });
      return null;
    }
    return textoDaLegenda(pedido.numero, pedido.ano, urlDoLink(base, token), pedido.idioma);
  } catch (e) {
    logger.warn("[proposta.link] falha inesperada ao criar o link rastreado", {
      proposal_id: pedido.propostaId,
      error: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
}
