/**
 * As páginas que o CLIENTE vê quando o link rastreado da proposta não abre o
 * PDF (rota `app/p/[token]/route.ts`, migration 9638).
 *
 * São páginas para gente, não respostas de API: quem abre é o cliente, no
 * navegador do celular, a partir do WhatsApp. Por isso HTML curto, no idioma
 * da organização, e não o JSON do `fail()`. A promessa do `fail()` que importa
 * aqui (#3971) é mantida na página de erro: o `X-Request-Id` do cabeçalho é o
 * mesmo da linha que a rota grava no log.
 *
 * Token inválido, inexistente e organização sem Propostas saem com a MESMA
 * página: a resposta não diz a quem tenta adivinhar se o token existe.
 */
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const CABECALHOS_DA_PAGINA = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
};

/** Os textos vêm do dicionário (nunca do cliente): não há conteúdo de terceiro na página. */
export function htmlDaPagina(titulo: string, texto: string, idioma: Idioma): string {
  return `<!doctype html><html lang="${idioma}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${titulo}</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;background:#f6f7f9;color:#1f2933}main{max-width:26rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .75rem}p{margin:0;line-height:1.5;color:#52606d}</style></head><body><main><h1>${titulo}</h1><p>${texto}</p></main></body></html>`;
}

/** Recebe os textos JÁ traduzidos: cada página traduz o próprio literal. */
function responder(codigo: number, titulo: string, texto: string, idioma: Idioma, extra: Record<string, string> = {}): Response {
  return new Response(htmlDaPagina(titulo, texto, idioma), {
    status: codigo,
    headers: { ...CABECALHOS_DA_PAGINA, ...extra },
  });
}

export function paginaNaoEncontrada(idioma: Idioma = "pt-BR"): Response {
  return responder(
    404,
    traduzir("Proposta não encontrada", idioma),
    traduzir("Este link não abre nenhuma proposta. Confira se copiou o endereço inteiro ou peça um novo link a quem enviou.", idioma),
    idioma,
  );
}

export function paginaIndisponivel(idioma: Idioma): Response {
  return responder(
    410,
    traduzir("Esta proposta não está mais disponível", idioma),
    traduzir("Ela foi cancelada ou substituída por uma versão nova. Fale com quem enviou para receber a proposta atual.", idioma),
    idioma,
  );
}

/** Falha nossa. O `requestId` é o mesmo que a rota gravou no log. */
export function paginaDeErro(requestId: string, idioma: Idioma = "pt-BR"): Response {
  return responder(
    500,
    traduzir("Não foi possível abrir a proposta agora", idioma),
    traduzir("Tente de novo em alguns minutos. Se continuar, avise quem enviou o link.", idioma),
    idioma,
    { "X-Request-Id": requestId },
  );
}
