/**
 * /api/v1/figurinhas — as figurinhas favoritas de quem está logado (melhorias de dez/2026).
 *
 *  - GET: lista com link assinado de 1 hora para a prévia.
 *  - POST `{ message_id }`: salva como favorita a figurinha (ou imagem WebP) de
 *    uma mensagem que a pessoa enxerga. O arquivo é COPIADO para
 *    `{org}/figurinhas/{user}/…`: a política de retenção apaga a mídia da
 *    conversa, a favorita fica.
 *  - DELETE `?id=`: tira dos favoritos (e apaga a cópia).
 *
 * Cada pessoa tem as suas: a leitura e a escrita filtram por `user_id`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const BUCKET = "whatsapp-media";
const LIMITE_DE_FAVORITAS = 200;

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "figurinhas" });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("figurinhas_favoritas")
    .select("id, storage_path, mime, created_at")
    .eq("organization_id", authz.org.orgId)
    .eq("user_id", authz.user.id)
    .order("created_at", { ascending: false })
    .limit(LIMITE_DE_FAVORITAS);
  if (error) return fail("internal_error", traduzir("Não consegui ler as figurinhas.", authz.user.idioma), 500, { requestId });
  const linhas = (data ?? []) as Array<{ id: string; storage_path: string; mime: string; created_at: string }>;
  const assinadas = linhas.length
    ? await admin.storage.from(BUCKET).createSignedUrls(linhas.map((l) => l.storage_path), 3600)
    : { data: [] as Array<{ signedUrl: string | null }> };
  const urls = assinadas.data ?? [];
  return ok(
    linhas.map((l, i) => ({ id: l.id, mime: l.mime, url: urls[i]?.signedUrl ?? null, created_at: l.created_at })),
    { requestId },
  );
}

const salvarSchema = z.object({ message_id: z.string().uuid() }).strict();

export async function POST(req: NextRequest): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "figurinhas" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const corpo = salvarSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) return fail("validation_failed", t("Dados inválidos."), 422, { requestId });

  // A sessão (RLS) decide se a pessoa enxerga a mensagem: conversa privada de
  // outro atendente não vira favorita de quem não a vê.
  const sessao = await createClient();
  const { data: msg } = await sessao
    .from("messages")
    .select("id, type, media_storage_path, media_mime")
    .eq("id", corpo.data.message_id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  const m = msg as { id: string; type: string; media_storage_path: string | null; media_mime: string | null } | null;
  if (!m || !m.media_storage_path) return fail("not_found", t("Figurinha não encontrada."), 404, { requestId });
  const mime = m.media_mime ?? "image/webp";
  if (m.type !== "sticker" && mime !== "image/webp") {
    return fail("validation_failed", t("Só figurinhas podem ser favoritadas."), 422, { requestId });
  }

  const admin = createAdminClient();
  const destino = `${authz.org.orgId}/figurinhas/${authz.user.id}/${m.id}.webp`;
  const copia = await admin.storage.from(BUCKET).copy(m.media_storage_path, destino);
  if (copia.error && !/exist|duplicate|409/i.test(copia.error.message)) {
    return fail("not_found", t("A mídia desta figurinha não está mais disponível."), 404, { requestId });
  }
  const { data: linha, error } = await admin
    .from("figurinhas_favoritas")
    .upsert(
      { organization_id: authz.org.orgId, user_id: authz.user.id, storage_path: destino, mime },
      { onConflict: "organization_id,user_id,storage_path" },
    )
    .select("id")
    .single();
  if (error) return fail("internal_error", t("Não consegui salvar a figurinha."), 500, { requestId });

  void audit({
    action: "sticker.favorited",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "figurinha",
    resourceId: (linha as { id: string }).id,
    requestId,
    metadata: { message_id: m.id },
  });
  return ok({ id: (linha as { id: string }).id }, { requestId });
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "figurinhas" });
  if (!authz.ok) return authz.response;
  const id = z.string().uuid().safeParse(new URL(req.url).searchParams.get("id"));
  if (!id.success) return fail("validation_failed", "id inválido", 422, { requestId });
  const favoritaId = id.data;
  const admin = createAdminClient();
  const { data } = await admin
    .from("figurinhas_favoritas")
    .delete()
    .eq("id", id.data)
    .eq("organization_id", authz.org.orgId)
    .eq("user_id", authz.user.id)
    .select("storage_path")
    .maybeSingle();
  const caminho = (data as { storage_path?: string } | null)?.storage_path;
  if (caminho) await admin.storage.from(BUCKET).remove([caminho]);
  void audit({
    action: "sticker.unfavorited",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "figurinha",
    resourceId: favoritaId,
    requestId,
    metadata: {},
  });
  return ok({ id: id.data }, { requestId });
}
