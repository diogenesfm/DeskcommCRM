import { lerPaginaDoManual } from "@/lib/ajuda/manual";
import { requireAuth } from "@/lib/auth/server";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { AjudaConteudo } from "./_client";
import { PaginaDoManual } from "./_manual";

/**
 * A AJUDA DENTRO DO PRODUTO — o índice que faltava (issue #3567, fatia F1).
 *
 * ─── O problema que ela resolve ────────────────────────────────────────────
 *
 * O conteúdo sempre existiu — curso, guias e changelog. Só não existia ONDE a
 * dúvida acontece. Quem trava em "Vocabulário e campos" tinha de abrir outra
 * aba, procurar um artigo genérico e traduzi-lo para a tela onde estava. Cada
 * passo desse é um ponto de desistência que não aparece em relatório nenhum,
 * porque acontece antes do suporte.
 *
 * ─── O que esta fatia NÃO faz, de propósito ────────────────────────────────
 *
 * Não tem busca própria (o ⌘K já indexa telas, funções e o manual), não tem
 * prosa longa e não tem link externo. O artigo completo, versionado e com
 * capturas é a fatia F3; aqui é o índice do que dá para fazer agora.
 *
 * ─── Porta autenticada; conteúdo acompanha o contexto da interface ────────
 *
 * O corpo usa o MESMO AuthProvider do Sidebar, com papel, áreas combinadas,
 * módulos e capacidades já resolvidos no layout. O provider de idioma mantém
 * a troca instantânea pelo seletor; o servidor continua guardando esta porta.
 *
 * `?manual=<página>` abre a página do manual do sistema, o destino da busca do topo.
 */
export const dynamic = "force-dynamic";

export default async function AjudaPage({ searchParams }: { searchParams: Promise<{ manual?: string | string[] }> }) {
  const user = await requireAuth();
  const { manual } = await searchParams;
  if (typeof manual === "string" && manual.length <= 160) {
    const secoes = await lerPaginaDoManual(createAdminClient(), manual, user.is_platform_admin && !user.support);
    return (
      <PaginaDoManual
        pagina={manual}
        secoes={secoes}
        voltar={traduzir("Voltar para a Ajuda", user.idioma)}
        vazia={traduzir("Esta página não está no manual.", user.idioma)}
      />
    );
  }
  return <AjudaConteudo />;
}
