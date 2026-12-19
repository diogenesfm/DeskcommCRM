/**
 * GET /api/v1/conversations/[id]/participantes-do-grupo — quem está no grupo do
 * WhatsApp, para o `@` do compositor. Canal sem lista de participantes devolve
 * vazio (o `@` fica texto comum). O nome é o do contato no CRM; sem contato, o que
 * a pessoa usa no WhatsApp (das mensagens deste grupo); sem nenhum, o telefone.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { CHANNEL_SESSION_REF_COLUMNS, getAdapter, resolveSessionRef } from "@/lib/channels";
import { criarIngestDeGrupoDb } from "@/lib/grupos/ingest";
import { traduzir } from "@/lib/i18n/dicionario";
import { lerRemetenteDeGrupo, type RemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const LOTE = 100;

/** O nome vai dentro de `@[Nome](mencao:…)`: colchete e quebra de linha quebrariam o token. */
const limpo = (nome: string) => nome.replace(/[\[\]()\s]+/g, " ").trim().slice(0, 100);

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "conversations" });
  if (!auth.ok) return auth.response;
  const t = (texto: string) => traduzir(texto, auth.user.idioma);
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  const orgId = auth.org.orgId;

  // Pelo cliente da sessão: a RLS decide se o atendente enxerga a conversa.
  const db = await createClient();
  const { data } = await db
    .from("conversations")
    .select(`id, is_group, group_chat_id, channel_sessions:channel_session_id(${CHANNEL_SESSION_REF_COLUMNS}, phone_number)`)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  const conversa = data as unknown as {
    is_group: boolean;
    group_chat_id: string | null;
    channel_sessions: (Parameters<typeof resolveSessionRef>[0] & { provider: string; phone_number: string | null }) | null;
  } | null;
  if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });
  const sessao = conversa.channel_sessions;
  if (!conversa.is_group || !conversa.group_chat_id || !sessao) return ok([], { requestId });

  const adapter = getAdapter(sessao.provider as Parameters<typeof getAdapter>[0]);
  if (!adapter.listGroupParticipants) return ok([], { requestId });
  let participantes: Awaited<ReturnType<NonNullable<typeof adapter.listGroupParticipants>>>;
  try {
    participantes = await adapter.listGroupParticipants({
      sessionRef: resolveSessionRef(sessao),
      groupChatId: conversa.group_chat_id,
    });
  } catch {
    return fail("channel_unavailable", t("WhatsApp indisponível no momento."), 503, { requestId });
  }

  const nosso = sessao.phone_number?.replace(/\D/g, "") ?? null;
  const pessoas = participantes
    .filter((p) => !nosso || p.phone !== `+${nosso}`)
    .map((p) => ({ jid: p.id, name: null, phone: p.phone, lid: p.id.endsWith("@lid") ? p.id.slice(0, -4) : null }));

  const admin = createAdminClient();
  const ingest = criarIngestDeGrupoDb(admin);
  const lotes: RemetenteDeGrupo[][] = [];
  for (let i = 0; i < pessoas.length; i += LOTE) {
    lotes.push(pessoas.slice(i, i + LOTE).map(({ name, phone, lid }) => ({ name, phone, lid })));
  }
  const [nomeados, recentes] = await Promise.all([
    Promise.all(lotes.map((l) => ingest.rotulosDasMencoes(orgId, l))).then((r) => r.flat()),
    db
      .from("messages")
      .select("metadata")
      .eq("organization_id", orgId)
      .eq("conversation_id", id)
      .eq("direction", "inbound")
      .order("sent_at", { ascending: false })
      .limit(500),
  ]);
  const noWhatsapp = new Map<string, string>();
  for (const linha of (recentes.data ?? []) as Array<{ metadata: unknown }>) {
    const autor = lerRemetenteDeGrupo(linha.metadata);
    if (!autor?.name) continue;
    for (const chave of [autor.lid, autor.phone]) if (chave && !noWhatsapp.has(chave)) noWhatsapp.set(chave, autor.name);
  }

  const lista = pessoas
    .map((p, i) => {
      const nome =
        nomeados[i]?.name ?? noWhatsapp.get(p.lid ?? "") ?? noWhatsapp.get(p.phone ?? "") ?? p.phone ?? t("Participante");
      return { id: p.jid, nome: limpo(nome) || t("Participante"), telefone: p.phone };
    })
    .sort((a, b) => Number(a.nome.startsWith("+")) - Number(b.nome.startsWith("+")) || a.nome.localeCompare(b.nome, "pt-BR"));
  return ok(lista, { requestId });
}
