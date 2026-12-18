/**
 * COR E LOGO DE CADA CANAL — validação, caminhos do logo e URL pública.
 *
 * Desenho em `docs/specs/cor-e-logo-do-canal.md`. Mesmo desenho do logo da
 * marca (`lib/branding/logo.ts`) e da foto do usuário (`lib/perfil/foto.ts`):
 *
 * - A cor vira CSS na tela (variável num `style`). Só `#RRGGBB` passa — aqui,
 *   na rota e num CHECK do banco. Texto livre seria injeção de CSS.
 * - Bucket PÚBLICO `channel-logos` (migration 9633): o logo aparece num `<img>`
 *   em toda linha da lista, e uma URL assinada venceria sozinha.
 * - Caminho `<organization_id>/<channel_session_id>/<uuid>.<png|jpg>`: o uuid
 *   não é enumerável, e o prefixo é o que impede apagar o logo de outro canal.
 * - O banco guarda o CAMINHO; a URL é calculada aqui.
 */
import { baseDoStorage, caminhoBateComPrefixo } from "@/lib/branding/logo";
import { frenteSobreACor } from "@/lib/leads/cor-da-etapa";
import { randomId } from "@/lib/random-id";

export const BUCKET_DE_LOGOS_DO_CANAL = "channel-logos";

/** 256 KB. O mesmo número do `file_size_limit` do bucket (migration 9633). */
export const TAMANHO_MAXIMO_DO_LOGO_DO_CANAL = 256 * 1024;

/** Lado do quadrado em que a tela encaixa o logo antes de enviar. */
export const LADO_DO_LOGO_DO_CANAL = 256;

const COR_DO_CANAL = /^#[0-9a-f]{6}$/i;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const FORMA_DO_CAMINHO = new RegExp(`^${UUID}/${UUID}/${UUID}\\.(png|jpg)$`, "i");

export function corDoCanalValida(valor: unknown): valor is string {
  return typeof valor === "string" && COR_DO_CANAL.test(valor);
}

export function prefixoDoLogoDoCanal(orgId: string, canalId: string): string {
  return `${orgId}/${canalId}/`;
}

export function caminhoNovoDoLogoDoCanal(orgId: string, canalId: string, extensao: "png" | "jpg"): string {
  return `${prefixoDoLogoDoCanal(orgId, canalId)}${randomId()}.${extensao}`;
}

/** O logo é DESTE canal desta empresa? Decide se o `service_role` pode apagar o objeto. */
export function logoEhDoCanal(caminho: string | null | undefined, orgId: string, canalId: string): boolean {
  const limpo = (caminho ?? "").trim();
  if (limpo.length === 0) return false;
  return caminhoBateComPrefixo(limpo, prefixoDoLogoDoCanal(orgId, canalId));
}

export function urlDoLogoDoCanal(caminho: string, base: string = baseDoStorage()): string | null {
  const limpo = caminho.trim();
  const raiz = base.trim().replace(/\/+$/, "");
  if (!FORMA_DO_CAMINHO.test(limpo) || raiz.length === 0) return null;
  return `${raiz}/storage/v1/object/public/${BUCKET_DE_LOGOS_DO_CANAL}/${limpo}`;
}

export type AparenciaDoCanal = {
  /** A cor do canal, já validada; `null` = visual de sempre. */
  readonly cor: string | null;
  /** A cor do texto sobre a cor do canal (preto ou branco, a legível). */
  readonly frente: string | null;
  readonly logoUrl: string | null;
};

/** A aparência que a tela pinta — tudo que não passa na validação some, nunca vira CSS. */
export function aparenciaDoCanal(
  canal: { cor?: string | null; logo_caminho?: string | null } | null | undefined,
  base: string = baseDoStorage(),
): AparenciaDoCanal {
  const bruta = canal?.cor;
  const cor = corDoCanalValida(bruta) ? bruta.toLowerCase() : null;
  const caminho = canal?.logo_caminho;
  return {
    cor,
    frente: cor ? frenteSobreACor(cor) : null,
    logoUrl: typeof caminho === "string" ? urlDoLogoDoCanal(caminho, base) : null,
  };
}
