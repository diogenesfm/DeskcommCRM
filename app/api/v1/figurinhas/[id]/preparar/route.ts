/**
 * POST /api/v1/figurinhas/[id]/preparar — `{ conversation_id }`.
 *
 * O envio de mídia só aceita arquivo DENTRO da pasta da conversa
 * (`isMediaPathOwnedBy`). Esta rota copia a figurinha favorita para lá e
 * devolve o caminho; a tela então envia pelo caminho de sempre
 * (`POST /api/v1/messages`, `type: "sticker"`), com janela, opt-out, limite e
 * retry de qualquer mensagem.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ conversation_id: z.string().uuid() }).strict();

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "figurinhas" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const id = z.string().uuid().safeParse((await ctx.params).id);
  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!id.success || !corpo.success) return fail("validation_failed", t("Dados inválidos."), 422, { requestId });

  const sessao = await createClient();
  const { data: conversa } = await sessao
    .from("conversations")
    .select("id")
    .eq("id", corpo.data.conversation_id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });

  const admin = createAdminClient();
  const { data: fav } = await admin
    .from("figurinhas_favoritas")
    .select("storage_path, mime")
    .eq("id", id.data)
    .eq("organization_id", authz.org.orgId)
    .eq("user_id", authz.user.id)
    .maybeSingle();
  const f = fav as { storage_path: string; mime: string } | null;
  if (!f) return fail("not_found", t("Figurinha não encontrada."), 404, { requestId });

  const destino = `${authz.org.orgId}/${corpo.data.conversation_id}/out-${randomUUID()}.webp`;
  const { error } = await admin.storage.from("whatsapp-media").copy(f.storage_path, destino);
  if (error) return fail("internal_error", t("Não consegui preparar a figurinha."), 500, { requestId });
  return ok({ media_storage_path: destino, media_mime: f.mime }, { requestId });
}
