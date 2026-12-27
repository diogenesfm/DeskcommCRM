/**
 * A empresa da aba contra a empresa da sessão, no `proxy.ts` (#2335 e
 * docs/specs/separacao-entre-empresas.md). Vale para toda requisição que
 * declara a aba em `X-Org-Da-Aba`: rota, importação, envio de arquivo e server
 * action. Só RECUSA; nunca escolhe a empresa.
 *
 * Quem não dá para decidir aqui passa: pessoa com mais de uma empresa e sem
 * cookie válido (a rota resolve e o `requireRole` confere) e leitura que falhou.
 * No acompanhamento de plataforma a empresa é a do acompanhamento, e não a do
 * cookie.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { CODIGO_ORG_DIVERGENTE, HEADER_ORG_DA_ABA } from "@/lib/auth/org-da-aba";
import { empresasDaPessoa, lerEmpresasDaPessoa } from "@/lib/permissoes/porta-do-proxy";

const COOKIE_DA_EMPRESA = "active_org";

/** A empresa que a sessão resolve, ou `null` quando só a rota sabe dizer. */
export function empresaDaSessao(minhas: readonly string[], cookie: string | undefined): string | null {
  if (cookie && minhas.includes(cookie)) return cookie;
  return minhas.length === 1 ? minhas[0]! : null;
}

async function empresaDoAcompanhamento(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase.rpc("fn_support_context");
  if (error) throw new Error(`fn_support_context: ${error.message}`);
  const id = (data as { organization_id?: unknown } | null)?.organization_id;
  return typeof id === "string" ? id : null;
}

export async function portaDaAba(
  request: NextRequest,
  supabase: SupabaseClient,
  userId: string,
  requestId: string,
  /** Há cookie de acompanhamento: a empresa da sessão pode não ser a do cookie. */
  emAcompanhamento: boolean,
): Promise<NextResponse | null> {
  const daAba = request.headers.get(HEADER_ORG_DA_ABA)?.trim();
  if (!daAba) return null;
  let daSessao: string | null;
  try {
    const cookie = request.cookies.get(COOKIE_DA_EMPRESA)?.value;
    let minhas = await empresasDaPessoa(supabase, userId);
    // A lista vem de um cache curto: cookie fora dela pode ser empresa recém-criada
    // ou sobra de outro login. Só a leitura direta separa os dois.
    if (cookie && !minhas.includes(cookie)) minhas = await lerEmpresasDaPessoa(supabase);
    daSessao = empresaDaSessao(minhas, cookie);
    // Só consulta o acompanhamento quando ele pode mudar a resposta.
    if (emAcompanhamento || (daSessao !== null && daSessao !== daAba)) {
      daSessao = (await empresaDoAcompanhamento(supabase)) ?? daSessao;
    }
  } catch {
    return null;
  }
  if (daSessao === null || daSessao === daAba) return null;

  const { data } = await supabase.from("organizations").select("display_name").eq("id", daSessao).maybeSingle();
  return new NextResponse(
    JSON.stringify({
      error: {
        code: CODIGO_ORG_DIVERGENTE,
        message: "Esta aba está numa organização diferente da sessão. Recarregar?",
        details: {
          organization_id: daSessao,
          organization_name: (data as { display_name?: string } | null)?.display_name ?? null,
        },
      },
    }),
    { status: 409, headers: { "content-type": "application/json", "x-request-id": requestId } },
  );
}
