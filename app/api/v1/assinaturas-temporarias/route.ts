/**
 * GET /api/v1/assinaturas-temporarias — o histórico do "Assinar como…" (admin).
 *
 * Quem usou, em qual conversa, quando começou, quando terminou e com qual nome.
 * `?desde=AAAA-MM-DD` limita o período (padrão: últimos 30 dias). Até 500 linhas,
 * mais recentes primeiro, e o total por pessoa para o "quantas vezes".
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { createAdminClient } from "@/lib/supabase/admin";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

interface Linha {
  id: string;
  conversation_id: string;
  user_id: string;
  nome: string;
  inicio: string;
  expira_em: string;
  encerrada_em: string | null;
  conversa: { contacts: { name: string | null; display_name: string | null; phone_number: string | null } | null } | null;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "assinaturas_temporarias" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const desdeParam = req.nextUrl.searchParams.get("desde");
  const desde =
    desdeParam && /^\d{4}-\d{2}-\d{2}$/.test(desdeParam)
      ? new Date(`${desdeParam}T00:00:00`)
      : new Date(Date.now() - 30 * 86_400_000);

  const { data, error } = await createAdminClient()
    .from("assinaturas_temporarias")
    .select(
      "id, conversation_id, user_id, nome, inicio, expira_em, encerrada_em, conversa:conversations(contacts(name, display_name, phone_number))",
    )
    .eq("organization_id", orgId)
    .gte("inicio", desde.toISOString())
    .order("inicio", { ascending: false })
    .limit(500);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const linhas = (data ?? []) as unknown as Linha[];
  const nomes = await nomesDosAtendentes(orgId, linhas.map((l) => l.user_id));
  const porPessoa = new Map<string, number>();
  for (const l of linhas) porPessoa.set(l.user_id, (porPessoa.get(l.user_id) ?? 0) + 1);

  return ok(
    {
      usos: linhas.map((l) => ({
        id: l.id,
        conversation_id: l.conversation_id,
        user_id: l.user_id,
        atendente: nomes.get(l.user_id) ?? null,
        contato: l.conversa?.contacts ? rotuloDoContato(l.conversa.contacts) : null,
        nome_usado: l.nome,
        inicio: l.inicio,
        fim: l.encerrada_em ?? l.expira_em,
        encerrada_antes: Boolean(l.encerrada_em),
      })),
      por_atendente: [...porPessoa.entries()].map(([user_id, vezes]) => ({
        user_id,
        atendente: nomes.get(user_id) ?? null,
        vezes,
      })),
    },
    { requestId },
  );
}
