/**
 * GET /api/v1/messages/busca?q=&conversation_id= — busca em mensagens de
 * qualquer data (docs/specs/busca-em-mensagens.md). Só com sessão de pessoa.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { registrarAcessoDoAdminAoPrivado } from "@/lib/channels/acesso-ao-canal";
import { traduzir } from "@/lib/i18n/dicionario";
import { conferirOrgNaLeitura } from "@/lib/inbox/autorizacao-da-leitura";
import { LIMITE_NA_CONVERSA, LIMITE_NA_LISTA } from "@/lib/inbox/busca-em-mensagens";
import { buscarMensagens } from "@/lib/inbox/buscar-mensagens";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const parametros = z.object({
  q: z.string().trim().min(1).max(200),
  conversation_id: z.uuid().nullable(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "messages" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const organizationId = authz.org.orgId;
  const divergente = conferirOrgNaLeitura(req, organizationId, requestId);
  if (divergente) return divergente;

  const url = new URL(req.url);
  const lido = parametros.safeParse({
    q: url.searchParams.get("q") ?? "",
    conversation_id: url.searchParams.get("conversation_id"),
  });
  if (!lido.success) return fail("validation_failed", t("Query inválida."), 422, { requestId });
  const { q, conversation_id: conversaId } = lido.data;

  const sessao = await createClient();
  if (conversaId) {
    const { data: conversa } = await sessao
      .from("conversations")
      .select("channel_session_id")
      .eq("id", conversaId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });
    await registrarAcessoDoAdminAoPrivado(sessao, {
      organizationId,
      userId: authz.user.id,
      canalId: (conversa as { channel_session_id: string | null }).channel_session_id,
      conversaId,
      requestId,
    }).catch(() => undefined);
  }

  try {
    const resultado = await buscarMensagens({
      sessao,
      admin: createAdminClient(),
      organizationId,
      actor: { type: "user", id: authz.user.id, role: authz.org.role },
      termo: q,
      conversaId,
      limite: conversaId ? LIMITE_NA_CONVERSA : LIMITE_NA_LISTA,
    });
    return ok(resultado, { requestId });
  } catch (erro) {
    logger.error("busca em mensagens falhou", {
      request_id: requestId,
      erro: erro instanceof Error ? erro.message : "desconhecido",
    });
    return fail("internal_error", t("Não consegui buscar nas mensagens."), 500, { requestId });
  }
}
