import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { corDoCanalValida } from "@/lib/channels/aparencia";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/**
 * A COR DO CANAL na lista de conversas (docs/specs/cor-e-logo-do-canal.md).
 * Só `#RRGGBB` ou `null` (visual de sempre): o valor vira CSS na tela. O logo
 * tem a rota dele, `./logo`, porque passa pelo antivírus.
 */
const corpoSchema = z
  .object({
    cor: z
      .string()
      .refine(corDoCanalValida)
      .transform((c) => c.toLowerCase())
      .nullable(),
  })
  .strict();

export async function PATCH(req: NextRequest, { params }: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const auth = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!auth.ok) return auth.response;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return fail("validation_failed", "Canal inválido.", 422, { requestId });

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return fail("validation_failed", "Informe a cor no formato #RRGGBB, ou nenhuma.", 422, { requestId });

  const db = createAdminClient();
  const { data: antes, error: erroDeLeitura } = await db
    .from("channel_sessions")
    .select("cor")
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .is("archived_at", null)
    .maybeSingle();
  if (erroDeLeitura)
    return fail("internal_error", "Não foi possível ler a aparência do canal.", 500, { requestId });
  if (!antes) return fail("not_found", "Canal não encontrado.", 404, { requestId });

  const cor = parsed.data.cor;
  const anterior = (antes as { cor: string | null }).cor ?? null;
  if (anterior === cor) return ok({ id, cor }, { requestId });

  const { data, error } = await db
    .from("channel_sessions")
    .update({ cor })
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .is("archived_at", null)
    .select("id, cor")
    .maybeSingle();
  if (error) return fail("internal_error", "Não foi possível salvar a cor do canal.", 500, { requestId });
  if (!data) return fail("not_found", "Canal não encontrado.", 404, { requestId });

  void audit({
    action: "channel.appearance_updated",
    actorUserId: auth.user.id,
    organizationId: auth.org.orgId,
    resourceType: "channel_session",
    resourceId: id,
    requestId,
    metadata: { campo: "cor", de: anterior, para: cor },
  });
  return ok(data, { requestId });
}
