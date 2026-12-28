/** A porta das três rotas da conversa: cargo, módulo, e a conversa lida pela SESSÃO (quem não a enxerga não chega ao cliente). */
import { z } from "zod";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { funcaoFechada } from "@/lib/instalacao/funcao-fechada";
import { createClient } from "@/lib/supabase/server";

interface Porta {
  org: string;
  userId: string;
  conversaId: string;
  contactId: string;
  nome: string | null;
  demandaId: string | null;
}

export async function abrirConversa(id: string, requestId: string): Promise<{ ok: true; p: Porta } | { ok: false; response: Response }> {
  const auth = await requireRole("agent", { requestId, resource: "conversations" });
  if (!auth.ok) return { ok: false, response: auth.response };
  const org = auth.org.orgId;
  const fechada = await funcaoFechada("programas", org, requestId);
  if (fechada) return { ok: false, response: fechada };
  const naoAchei = { ok: false as const, response: fail("not_found", "Conversa não encontrada.", 404, { requestId }) };
  if (!z.uuid().safeParse(id).success) return naoAchei;
  const { data, error } = await (await createClient())
    .from("conversations")
    .select("contact_id, is_group, current_demanda_id, contact:contacts(name, display_name)")
    .eq("organization_id", org)
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, response: fail("internal_error", "Não consegui ler a conversa.", 500, { requestId }) };
  const conversa = data as unknown as { contact_id: string | null; is_group: boolean | null; current_demanda_id: string | null; contact: { name: string | null; display_name: string | null } | null } | null;
  if (!conversa) return naoAchei;
  if (conversa.is_group || !conversa.contact_id) {
    return { ok: false, response: fail("state_conflict", "Isto vale só para conversa com um cliente.", 409, { requestId }) };
  }
  return {
    ok: true,
    p: { org, userId: auth.user.id, conversaId: id, contactId: conversa.contact_id, nome: nomeDoContato(conversa.contact) ?? null, demandaId: conversa.current_demanda_id },
  };
}
