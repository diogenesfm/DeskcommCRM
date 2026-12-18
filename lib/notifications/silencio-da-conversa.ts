/**
 * Quem silenciou esta conversa (menu do botão direito, migration 9632). O
 * silêncio é por pessoa e só cala som, aviso na tela e push de MENSAGEM; a
 * menção numa nota continua avisando (como no WhatsApp). Falha de leitura =
 * ninguém silenciado: um aviso a mais incomoda, um a menos deixa cliente sem
 * resposta (a mesma régua de `destinatariosDoInbound`).
 */
import { estaSilenciada } from "@/lib/inbox/conversa-do-usuario";
import { logger } from "@/lib/logger";

interface Leitor {
  from: (t: string) => unknown;
}
interface Consulta {
  select: (c: string) => Consulta;
  eq: (c: string, v: unknown) => Consulta;
  not: (c: string, op: string, v: unknown) => Consulta;
  then: PromiseLike<{ data: unknown[] | null; error: { message?: string } | null }>["then"];
}

export async function quemSilenciouAConversa(
  db: Leitor,
  organizationId: string,
  conversationId: string,
  agora: Date = new Date(),
): Promise<string[]> {
  try {
    const { data, error } = await (db.from("conversa_do_usuario") as Consulta)
      .select("user_id, silenciada_ate")
      .eq("organization_id", organizationId)
      .eq("conversation_id", conversationId)
      .not("silenciada_ate", "is", null);
    if (error) throw new Error(error.message ?? "leitura");
    return ((data ?? []) as Array<{ user_id: string; silenciada_ate: string | null }>)
      .filter((l) => estaSilenciada(l.silenciada_ate, agora))
      .map((l) => l.user_id);
  } catch (err) {
    logger.warn("silencio_da_conversa_leitura_falhou", {
      organization_id: organizationId,
      conversation_id: conversationId,
      detail: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
}
