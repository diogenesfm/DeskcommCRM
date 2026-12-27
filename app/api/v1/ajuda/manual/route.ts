/** GET /api/v1/ajuda/manual?q= : busca no manual do sistema, para a busca do topo. Só com sessão. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { MINIMO_PARA_BUSCAR_NO_MANUAL, buscarNoManual } from "@/lib/ajuda/manual";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const termo = z.string().trim().min(MINIMO_PARA_BUSCAR_NO_MANUAL).max(200);

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("viewer", { requestId, resource: "ajuda" });
  if (!auth.ok) return auth.response;
  const t = (texto: string) => traduzir(texto, auth.user.idioma);
  const lido = termo.safeParse(new URL(req.url).searchParams.get("q") ?? "");
  if (!lido.success) return fail("validation_failed", t("Query inválida."), 422, { requestId });
  try {
    return ok(await buscarNoManual(createAdminClient(), lido.data, auth.user.is_platform_admin && !auth.user.support), { requestId });
  } catch (e) {
    logger.error("ajuda.manual: busca falhou", { detail: e instanceof Error ? e.message : String(e), requestId });
    return fail("internal_error", t("Erro ao buscar no manual."), 500, { requestId });
  }
}
