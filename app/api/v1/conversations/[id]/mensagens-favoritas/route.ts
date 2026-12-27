/**
 * GET /api/v1/conversations/[id]/mensagens-favoritas — as mensagens da conversa
 * com a estrela de quem pede (docs/specs/acoes-da-mensagem.md). Tudo pela sessão:
 * a RLS devolve só as estrelas da pessoa e só as mensagens que ela pode ler.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { registrarAcessoDoAdminAoPrivado } from "@/lib/channels/acesso-ao-canal";
import { traduzir } from "@/lib/i18n/dicionario";
import { conferirOrgNaLeitura } from "@/lib/inbox/autorizacao-da-leitura";
import type { MensagemFavorita } from "@/lib/inbox/mensagens-favoritas";
import { podeVerPessoal, type ContatoDaMarcaPessoal } from "@/lib/inbox/pessoal";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const LIMITE = 200;

type Linha = {
  messages: Omit<MensagemFavorita, "body"> & {
    body: string | null;
    revoked_at: string | null;
    metadata: Record<string, unknown> | null;
  };
};

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "messages" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const organizationId = authz.org.orgId;
  const divergente = conferirOrgNaLeitura(req, organizationId, requestId);
  if (divergente) return divergente;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) {
    return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  }

  const sessao = await createClient();
  const { data: lida } = await sessao
    .from("conversations")
    .select("channel_session_id, contacts:contact_id (is_personal, personal_owner_user_id)")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const conversa = lida as unknown as {
    channel_session_id: string | null;
    contacts: ContatoDaMarcaPessoal | null;
  } | null;
  const ator = { type: "user" as const, id: authz.user.id, role: authz.org.role };
  if (!conversa || !podeVerPessoal(ator, conversa.contacts)) {
    return fail("not_found", t("Conversa não encontrada."), 404, { requestId });
  }
  await registrarAcessoDoAdminAoPrivado(sessao, {
    organizationId,
    userId: authz.user.id,
    canalId: conversa.channel_session_id,
    conversaId: id,
    requestId,
  }).catch(() => undefined);

  const { data, error } = await sessao
    .from("mensagens_favoritas" as never)
    .select("favorita_em, messages:message_id!inner (id, sent_at, direction, type, body, revoked_at, metadata)")
    .eq("organization_id", organizationId)
    .eq("conversation_id", id)
    .eq("user_id", authz.user.id)
    .order("favorita_em", { ascending: false })
    .limit(LIMITE);
  if (error) return fail("internal_error", t("Não consegui ler as favoritas."), 500, { requestId });

  const itens: MensagemFavorita[] = ((data ?? []) as unknown as Linha[])
    .map((l) => l.messages)
    // Apagada ou oculta: o texto saiu de cena, e a estrela não o traz de volta.
    .filter((m) => !m.revoked_at && !m.metadata?.crm_hidden_at)
    .map((m) => ({
      id: m.id,
      sent_at: m.sent_at,
      direction: m.direction,
      type: m.type,
      // O corpo de um contato compartilhado é o cartão cru.
      body: m.type === "contact" ? "" : (m.body ?? ""),
    }));
  return ok(itens, { requestId });
}
