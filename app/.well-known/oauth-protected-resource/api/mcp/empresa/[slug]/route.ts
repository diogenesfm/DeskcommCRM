/**
 * GET /.well-known/oauth-protected-resource/api/mcp/empresa/<slug> — metadados do
 * recurso MCP de UMA empresa (RFC 9728 §3.1). Responde igual para slug que não
 * existe: consultar o banco aqui diria a qualquer um quais empresas há na
 * instalação. Quem confere é o consentimento e o `/api/mcp/empresa/<slug>`.
 */
import { fail } from "@/lib/api/wrappers";
import { enderecosOAuth, SLUG_DA_EMPRESA } from "@/lib/mcp/oauth/config";
import { CABECALHOS_DE_DESCOBERTA, metadadosDoRecurso } from "@/lib/mcp/oauth/metadados";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await params;
  if (!SLUG_DA_EMPRESA.test(slug)) return fail("not_found", "Recurso não encontrado.", 404);
  return new Response(JSON.stringify(metadadosDoRecurso(enderecosOAuth(undefined, slug))), {
    status: 200,
    headers: CABECALHOS_DE_DESCOBERTA,
  });
}
