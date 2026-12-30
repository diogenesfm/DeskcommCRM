/**
 * GET /p/<token> — o link rastreado da proposta (migration 9638).
 *
 * Pública: quem abre é o cliente, pelo link que chegou na legenda do PDF no
 * WhatsApp, sem sessão. A organização sai da LINHA achada pelo hash do token,
 * nunca do pedido (`lib/propostas/abertura-da-proposta.ts`).
 *
 * Entrega o mesmo PDF que foi enviado, lido do bucket privado `propostas` pelo
 * servidor. A URL do armazenamento nunca aparece para o cliente.
 *
 * Só conta a abertura quem não é robô de pré-visualização: o próprio WhatsApp
 * busca o link ao receber a mensagem, e o HEAD de quem só confere o link
 * também não conta.
 *
 * Token inválido, inexistente, organização sem Propostas e erro saem com a
 * MESMA página de "não encontrada". Proposta cancelada ou substituída tem
 * página própria, para o cliente saber que deve pedir a versão nova.
 */
import { randomUUID } from "node:crypto";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail } from "@/lib/api/wrappers";
import { env } from "@/lib/env";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { idiomaDoAviso } from "@/lib/i18n/idioma-do-aviso";
import { logger } from "@/lib/logger";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { abrirProposta } from "@/lib/propostas/abertura-da-proposta";
import { FORMATO_DO_TOKEN, ehRoboDePrevia, resumoDoVisitante } from "@/lib/propostas/link-rastreado";
import { paginaDeErro, paginaIndisponivel, paginaNaoEncontrada } from "@/lib/propostas/pagina-do-link";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Por IP: 30 aberturas por minuto. Mesmo teto do link rastreável de anúncio. */
const LIMITE_POR_IP = 30;
const JANELA_SEGUNDOS = 60;

async function atender(req: Request, token: string, contar: boolean): Promise<Response> {
  try {
    const ip = ipDoCliente(req.headers);
    const teto = await checkRateLimit(`proposta:link:ip:${ip ?? "sem-ip"}`, LIMITE_POR_IP, JANELA_SEGUNDOS);
    // Quem estoura o teto é robô ou ataque, não o cliente: resposta de máquina.
    if (!teto.allowed) {
      return fail("rate_limited", "Muitas aberturas seguidas. Tente em um minuto.", 429, {
        headers: { "Retry-After": String(JANELA_SEGUNDOS) },
      });
    }

    if (!FORMATO_DO_TOKEN.test(token)) return paginaNaoEncontrada();

    const userAgent = req.headers.get("user-agent");
    const visitante =
      contar && !ehRoboDePrevia(userAgent)
        ? resumoDoVisitante(env.SUPABASE_SERVICE_ROLE_KEY, ip, userAgent)
        : null;

    const admin = createAdminClient();
    const resultado = await abrirProposta(admin, token, visitante);
    if (resultado.estado === "nao_encontrada") return paginaNaoEncontrada();

    const { proposta } = resultado;
    const ligadas = await capacidadesDaOrganizacao(admin, proposta.organizationId);
    if (!ligadas.includes("propostas")) return paginaNaoEncontrada();

    const idioma = await idiomaDoAviso(admin, proposta.organizationId);
    if (resultado.estado === "indisponivel") return paginaIndisponivel(idioma);

    const { data: arquivo, error } = await admin.storage.from("propostas").download(proposta.pdfPath as string);
    if (error || !arquivo) {
      logger.error("[proposta.link] PDF da proposta não foi lido do armazenamento", {
        proposal_id: proposta.propostaId,
        error: error?.message ?? "sem_arquivo",
      });
      return paginaNaoEncontrada(idioma);
    }

    const nome = proposta.numero && proposta.ano
      ? `proposta-${String(proposta.numero).padStart(4, "0")}-${proposta.ano}.pdf`
      : "proposta.pdf";
    const corpo = contar ? await arquivo.arrayBuffer() : null;
    return new Response(corpo, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${nome}"`,
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (erro) {
    // Mesma promessa do `fail()` (#3971): o ID que vai no cabeçalho é o da
    // linha do log. Sem o token no log: ele abre a proposta do cliente.
    const requestId = randomUUID();
    logger.error("[proposta.link] erro ao abrir o link da proposta", {
      request_id: requestId,
      error: erro instanceof Error ? erro.message : String(erro),
    });
    return paginaDeErro(requestId);
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return atender(req, token, true);
}

/** HEAD de quem confere o link (antivírus de e-mail, prévia): responde, mas não conta. */
export async function HEAD(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return atender(req, token, false);
}
