/**
 * GET /p/<token> — o link rastreado da proposta (migration 9634).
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
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { env } from "@/lib/env";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaDoAviso } from "@/lib/i18n/idioma-do-aviso";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { abrirProposta } from "@/lib/propostas/abertura-da-proposta";
import { FORMATO_DO_TOKEN, ehRoboDePrevia, resumoDoVisitante } from "@/lib/propostas/link-rastreado";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Por IP: 30 aberturas por minuto. Mesmo teto do link rastreável de anúncio. */
const LIMITE_POR_IP = 30;
const JANELA_SEGUNDOS = 60;

const CABECALHOS_DA_PAGINA = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
};

function pagina(titulo: string, texto: string, idioma: Idioma): string {
  const lang = idioma === "pt-BR" ? "pt-BR" : idioma;
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${titulo}</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;background:#f6f7f9;color:#1f2933}main{max-width:26rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .75rem}p{margin:0;line-height:1.5;color:#52606d}</style></head><body><main><h1>${titulo}</h1><p>${texto}</p></main></body></html>`;
}

function naoEncontrada(status = 404, idioma: Idioma = "pt-BR", extra: Record<string, string> = {}): Response {
  return new Response(
    pagina(
      traduzir("Proposta não encontrada", idioma),
      traduzir("Este link não abre nenhuma proposta. Confira se copiou o endereço inteiro ou peça um novo link a quem enviou.", idioma),
      idioma,
    ),
    { status, headers: { ...CABECALHOS_DA_PAGINA, ...extra } },
  );
}

function indisponivel(idioma: Idioma): Response {
  return new Response(
    pagina(
      traduzir("Esta proposta não está mais disponível", idioma),
      traduzir("Ela foi cancelada ou substituída por uma versão nova. Fale com quem enviou para receber a proposta atual.", idioma),
      idioma,
    ),
    { status: 410, headers: CABECALHOS_DA_PAGINA },
  );
}

async function atender(req: Request, token: string, contar: boolean): Promise<Response> {
  try {
    const ip = ipDoCliente(req.headers);
    const teto = await checkRateLimit(`proposta:link:ip:${ip ?? "sem-ip"}`, LIMITE_POR_IP, JANELA_SEGUNDOS);
    if (!teto.allowed) return naoEncontrada(429, "pt-BR", { "Retry-After": String(JANELA_SEGUNDOS) });

    if (!FORMATO_DO_TOKEN.test(token)) return naoEncontrada();

    const userAgent = req.headers.get("user-agent");
    const visitante =
      contar && !ehRoboDePrevia(userAgent)
        ? resumoDoVisitante(env.SUPABASE_SERVICE_ROLE_KEY, ip, userAgent)
        : null;

    const admin = createAdminClient();
    const resultado = await abrirProposta(admin, token, visitante);
    if (resultado.estado === "nao_encontrada") return naoEncontrada();

    const { proposta } = resultado;
    const ligadas = await capacidadesDaOrganizacao(admin, proposta.organizationId);
    if (!ligadas.includes("propostas")) return naoEncontrada();

    const idioma = await idiomaDoAviso(admin, proposta.organizationId);
    if (resultado.estado === "indisponivel") return indisponivel(idioma);

    const { data: arquivo, error } = await admin.storage.from("propostas").download(proposta.pdfPath as string);
    if (error || !arquivo) {
      logger.error("[proposta.link] PDF da proposta não foi lido do armazenamento", {
        proposal_id: proposta.propostaId,
        error: error?.message ?? "sem_arquivo",
      });
      return naoEncontrada(404, idioma);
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
    // Sem o token no log: ele abre a proposta do cliente.
    logger.error("[proposta.link] erro ao abrir o link da proposta", {
      error: erro instanceof Error ? erro.message : String(erro),
    });
    return naoEncontrada(500);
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
