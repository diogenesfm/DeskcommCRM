/**
 * A recusa padrão das rotas de upload (docs/specs/antivirus-na-midia.md).
 *
 * Toda rota que grava no Storage um arquivo vindo de uma pessoa chama isto
 * ANTES do `upload`: devolve a resposta de recusa, ou `null` quando o arquivo
 * pode seguir. Mesma régua em todas — 422 para o arquivo bloqueado (vírus ou
 * programa executável), 503 para o antivírus fora do ar (falha fechada: o
 * arquivo não é gravado sem exame).
 */
import { fail } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";

import { AntivirusIndisponivel, textoDoBloqueio, verificarArquivo } from "./antivirus";

export async function recusaDoAntivirus(
  dados: Uint8Array,
  opcoes: { nome?: string | null; requestId: string; origem: string; organizationId?: string },
): Promise<Response | null> {
  try {
    const r = await verificarArquivo(dados, { nome: opcoes.nome });
    if (r.situacao === "limpo") return null;
    logger.warn("[antivirus] arquivo recusado no upload", {
      origem: opcoes.origem,
      organization_id: opcoes.organizationId,
      motivo: r.motivo,
      detalhe: r.detalhe,
    });
    return fail("arquivo_bloqueado", textoDoBloqueio(r), 422, { requestId: opcoes.requestId });
  } catch (err) {
    if (!(err instanceof AntivirusIndisponivel)) throw err;
    logger.error("[antivirus] indisponível no upload", { origem: opcoes.origem, detail: err.message });
    return fail(
      "antivirus_indisponivel",
      "O antivírus não respondeu, e o arquivo não foi enviado. Tente em instantes.",
      503,
      { requestId: opcoes.requestId, headers: { "Retry-After": "30" } },
    );
  }
}
