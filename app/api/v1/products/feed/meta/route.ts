/**
 * POST /api/v1/products/feed/meta — o catálogo do WhatsApp Business (Gerenciador
 * de Comércio da Meta) como fonte do catálogo do CRM (migration 9629).
 *
 * Corpo: `{ catalog_id, token?, dry_run }`. O token só é exigido na primeira vez
 * (ou para trocar): depois, a rota usa o que está guardado, cifrado.
 *
 * O desenho é o do feed por URL, sem caminho paralelo: a rota lê a Meta e
 * entrega os registros à MESMA rota do feed (`../route.ts`, por `itens`), que
 * confere (`dry_run`) ou aplica com as mesmas regras, travas e auditoria. Com
 * `dry_run: false` a fonte fica gravada com `formato = 'meta'` e o cron
 * (`catalog-feed-sync`) passa a sincronizar sozinho a cada duas horas.
 */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  buscarCatalogoDaMeta,
  idDeCatalogoValido,
  lerFonteDaMeta,
  urlDoCatalogoDaMeta,
} from "@/lib/channels/catalogo-da-meta";
import { bufToBytea, encryptKey } from "@/lib/crypto/aes_gcm";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

import { POST as aplicarFeed } from "../route";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const corpoSchema = z.object({
  catalog_id: z.string().trim().max(30),
  token: z.string().trim().min(20).max(1000).optional(),
  dry_run: z.boolean().default(true),
});

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "catalogo_por_feed"))) return fail("not_found", "Not found", 404, { requestId });
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;
  if (!(await moduloLigado(admin, "catalogo_por_feed", orgId))) return fail("not_found", "Not found", 404, { requestId });

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !idDeCatalogoValido(parsed.data.catalog_id)) {
    return fail("validation_failed", t("Informe o ID do catálogo (só números) e o token de acesso."), 422, { requestId });
  }
  const corpo = parsed.data;

  // O token: o novo, ou o guardado para este mesmo catálogo.
  const { data: guardada } = await admin
    .from("catalog_feed_sources")
    .select("formato, meta_catalog_id, meta_token_cifrado, meta_token_iv, meta_token_tag")
    .eq("organization_id", orgId)
    .maybeSingle();
  const fonteGuardada = guardada as {
    formato: string;
    meta_catalog_id: string | null;
    meta_token_cifrado: unknown;
    meta_token_iv: unknown;
    meta_token_tag: unknown;
  } | null;
  const reaproveita = !corpo.token && fonteGuardada?.formato === "meta" && fonteGuardada.meta_catalog_id === corpo.catalog_id;
  if (!corpo.token && !reaproveita) {
    return fail("validation_failed", t("Cole o token de acesso da Meta."), 422, { requestId });
  }
  const leitura = corpo.token
    ? await buscarCatalogoDaMeta(corpo.catalog_id, corpo.token)
    : await lerFonteDaMeta(fonteGuardada!);
  if (!leitura.ok) {
    return fail("validation_failed", leitura.motivo, 422, { requestId, details: { meta: [leitura.motivo] } });
  }
  const itens = JSON.parse(leitura.texto) as Record<string, unknown>[];

  if (!corpo.dry_run) {
    const cifra = corpo.token ? encryptKey(corpo.token) : null;
    const { error } = await admin.from("catalog_feed_sources").upsert(
      {
        organization_id: orgId,
        url: urlDoCatalogoDaMeta(corpo.catalog_id),
        formato: "meta",
        mapeamento: {},
        ativo: true,
        meta_catalog_id: corpo.catalog_id,
        ...(cifra
          ? {
              meta_token_cifrado: bufToBytea(cifra.ciphertext),
              meta_token_iv: bufToBytea(cifra.iv),
              meta_token_tag: bufToBytea(cifra.tag),
              meta_token_last4: cifra.last4,
            }
          : {}),
        ultima_leitura_em: new Date().toISOString(),
        falhas_seguidas: 0,
        ultimo_erro: null,
      } as never,
      { onConflict: "organization_id" },
    );
    if (error) return fail("internal_error", t("Não foi possível guardar o catálogo da Meta."), 500, { requestId });
    await audit({
      action: "catalog.fonte_meta_salva",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "catalog_feed_source",
      resourceId: corpo.catalog_id,
      requestId,
      metadata: { catalog_id: corpo.catalog_id, token_last4: cifra?.last4 ?? null, itens: itens.length },
    });
  }

  // A mesma rota do feed, com os registros já lidos: conferir ou aplicar.
  const interno = new NextRequest(new URL("/api/v1/products/feed", req.url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ itens, dry_run: corpo.dry_run, salvar_fonte: false }),
  });
  return aplicarFeed(interno);
}
