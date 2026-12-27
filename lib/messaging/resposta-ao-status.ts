/**
 * A RESPOSTA A UM STATUS do WhatsApp (o "stories" de 24 horas).
 *
 * Quem responde a um status manda uma mensagem comum, citando algo que não está
 * na conversa: a citação aponta para `status@broadcast`. Sem esta leitura a
 * mensagem entra solta ("quanto custa?") e ninguém sabe de qual publicação se fala.
 *
 * O que o WhatsApp entrega junto é o TIPO, a LEGENDA e uma MINIATURA (alguns KB)
 * da publicação, e é isso que se guarda, em `messages.metadata.resposta_ao_status`.
 * O arquivo inteiro não vem: o status some do WhatsApp em 24 horas. A chave some
 * com o resto do `metadata` quando o contato é anonimizado.
 */
export const CONVERSA_DO_STATUS = "status@broadcast";

/** Medido em produção: a miniatura tem cerca de 6 mil caracteres. */
const TETO_DA_MINIATURA = 40_000;
const TETO_DA_LEGENDA = 1_000;
const PREFIXO = "data:image/jpeg;base64,";
/** Todo JPEG começa por FF D8 FF, que em base64 é `/9j/`. */
const JPEG_EM_BASE64 = /^\/9j\/[A-Za-z0-9+/]+={0,2}$/;

const TIPOS = ["imagem", "video", "audio", "texto", "outro"] as const;
export type TipoDoStatus = (typeof TIPOS)[number];

export interface RespostaAoStatus {
  tipo: TipoDoStatus;
  legenda?: string;
  /** `data:image/jpeg;base64,…`, pronta para o `<img>`. */
  miniatura?: string;
}

function objeto(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function legendaDe(v: unknown): string | null {
  if (typeof v !== "string") return null;
  return v.trim().slice(0, TETO_DA_LEGENDA) || null;
}

function miniaturaDe(v: unknown): string | null {
  return typeof v === "string" && v.length <= TETO_DA_MINIATURA && JPEG_EM_BASE64.test(v) ? PREFIXO + v : null;
}

/** Do `contextInfo` do Baileys. `null` quando a mensagem não responde a um status. */
export function extrairRespostaAoStatus(contexto: Record<string, unknown> | null): RespostaAoStatus | null {
  if (contexto?.remoteJid !== CONVERSA_DO_STATUS) return null;
  const citada = objeto(contexto.quotedMessage);
  const imagem = objeto(citada?.imageMessage);
  const video = objeto(citada?.videoMessage);
  const texto = legendaDe(citada?.conversation) ?? legendaDe(objeto(citada?.extendedTextMessage)?.text);
  const midia = imagem ?? video;
  const legenda = midia ? legendaDe(midia.caption) : texto;
  const miniatura = midia ? miniaturaDe(midia.jpegThumbnail) : null;
  return {
    tipo: imagem ? "imagem" : video ? "video" : objeto(citada?.audioMessage) ? "audio" : texto ? "texto" : "outro",
    ...(legenda ? { legenda } : {}),
    ...(miniatura ? { miniatura } : {}),
  };
}

/** O que está gravado, conferido de novo: a miniatura vai para o `src` de uma imagem. */
export function lerRespostaAoStatus(v: unknown): RespostaAoStatus | null {
  const o = objeto(v);
  const tipo = TIPOS.find((t) => t === o?.tipo);
  if (!o || !tipo) return null;
  const legenda = legendaDe(o.legenda);
  const bruta = typeof o.miniatura === "string" && o.miniatura.startsWith(PREFIXO) ? o.miniatura.slice(PREFIXO.length) : null;
  const miniatura = miniaturaDe(bruta);
  return { tipo, ...(legenda ? { legenda } : {}), ...(miniatura ? { miniatura } : {}) };
}
