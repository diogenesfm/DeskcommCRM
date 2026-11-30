/**
 * Onde a FOTO DO USUÁRIO mora — bucket, caminho e URL pública.
 *
 * Mesmo desenho do logo (`lib/branding/logo.ts`), com um bucket só dela
 * (`user-photos`, migration 9516) para o `brand-logos` continuar exclusivo de
 * marca. O porquê inteiro está em `docs/specs/foto-do-usuario.md`.
 *
 * - Bucket PÚBLICO: a foto aparece num `<img>` em toda tela (menu do usuário,
 *   listas da equipe), e URL assinada venceria sozinha.
 * - Caminho `<user_id>/<uuid>.<png|jpg>`: o uuid do arquivo não é enumerável, e
 *   o prefixo do dono é o que impede alguém de apagar a foto de outra pessoa.
 * - O ponteiro é o CAMINHO (`user_metadata.avatar_path`). A URL é calculada, e
 *   o `avatar_url` gravado junto existe só para quem ainda lê o campo antigo.
 */
import { baseDoStorage, caminhoBateComPrefixo } from "@/lib/branding/logo";
import { randomId } from "@/lib/random-id";

export const BUCKET_DE_FOTOS = "user-photos";

/**
 * 256 KB. O mesmo número do `file_size_limit` do bucket (migration 9516).
 * A tela reduz a foto para 512×512 em JPG antes de enviar, o que dá bem menos.
 */
export const TAMANHO_MAXIMO_DA_FOTO = 256 * 1024;

/** Lado do quadrado que a tela envia. */
export const LADO_DA_FOTO = 512;

export function prefixoDoUsuario(userId: string): string {
  return `${userId}/`;
}

export function caminhoNovoDaFoto(userId: string, extensao: "png" | "jpg"): string {
  return `${prefixoDoUsuario(userId)}${randomId()}.${extensao}`;
}

/** A foto é DESTA pessoa? Decide se o `service_role` pode apagar o objeto. */
export function fotoEhDoUsuario(caminho: string | null | undefined, userId: string): boolean {
  const limpo = (caminho ?? "").trim();
  if (limpo.length === 0) return false;
  return caminhoBateComPrefixo(limpo, prefixoDoUsuario(userId));
}

export function urlPublicaDaFoto(caminho: string, base: string = baseDoStorage()): string | null {
  const limpo = caminho.trim().replace(/^\/+/, "");
  const raiz = base.trim().replace(/\/+$/, "");
  if (limpo.length === 0 || raiz.length === 0) return null;
  return `${raiz}/storage/v1/object/public/${BUCKET_DE_FOTOS}/${limpo}`;
}

/**
 * A foto que a tela mostra: o arquivo enviado vence o link colado.
 *
 * O `user_metadata` é escrito pela própria pessoa, então o caminho só vale se
 * estiver no prefixo DELA; fora disso, cai no link antigo.
 */
export function fotoDoUsuario(
  meta: { avatar_path?: unknown; avatar_url?: unknown } | null | undefined,
  userId: string,
  base: string = baseDoStorage(),
): string | null {
  const caminho = typeof meta?.avatar_path === "string" ? meta.avatar_path : null;
  if (caminho && fotoEhDoUsuario(caminho, userId)) {
    const url = urlPublicaDaFoto(caminho, base);
    if (url) return url;
  }
  const colada = typeof meta?.avatar_url === "string" ? meta.avatar_url.trim() : "";
  return colada.length > 0 ? colada : null;
}
