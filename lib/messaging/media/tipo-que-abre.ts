/**
 * O que pode ABRIR no navegador e o que só pode ser BAIXADO.
 *
 * Na instalação de um servidor só, a mídia sai do mesmo endereço do CRM (a rota
 * `/api/v1/messages/[id]/media` e o `/storage/v1` atrás do Caddy). Uma página
 * HTML, um SVG ou um XML mandado por um contato e aberto ali executa com a
 * sessão de quem clicou: lê o que o atendente lê. O antivírus não ajuda, porque
 * o arquivo não é vírus, e `nosniff` também não: o tipo declarado já é HTML.
 *
 * É lista do que PODE, não do que não pode: tipo novo ou estranho só baixa.
 */
import { DOCUMENT_MIMES } from "@/lib/messaging/media/upload-validation";

export const TIPO_SO_PARA_BAIXAR = "application/octet-stream";

const IMAGENS = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/avif",
  "image/heic",
  "image/heif",
]);

/** XML pode carregar XHTML com script: sai da lista, venha com o nome que vier. */
function ehXml(base: string): boolean {
  return base.endsWith("/xml") || base.endsWith("+xml");
}

export function abreNoNavegadorSemRisco(mime: string | null | undefined): boolean {
  const inteiro = (mime ?? "").trim().toLowerCase();
  // Num `Content-Type` com vírgula o navegador usa o ÚLTIMO tipo:
  // `audio/ogg,text/html` abriria como página.
  if (inteiro.includes(",")) return false;
  const base = inteiro.split(";")[0]!.trim();
  if (ehXml(base)) return false;
  if (IMAGENS.has(base) || DOCUMENT_MIMES.has(base) || base === "application/mp4") return true;
  return /^(audio|video)\/[a-z0-9.+-]+$/.test(base);
}

/** O `Content-Type` que o CRM declara: o original quando é seguro abrir, bytes quando não é. */
export function tipoParaServir(mime: string | null | undefined): string {
  return mime && abreNoNavegadorSemRisco(mime) ? mime : TIPO_SO_PARA_BAIXAR;
}
