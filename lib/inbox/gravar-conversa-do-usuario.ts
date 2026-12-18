/**
 * Grava a linha de `conversa_do_usuario` (9632) para as rotas /silenciar e
 * /favorita. A escrita é do `service_role` (a sessão só lê a própria linha);
 * cada rota passa só a coluna que muda, e o upsert preserva a outra.
 */
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

export interface MudancaDaConversaDoUsuario {
  silenciada_ate?: string | null;
  favorita_em?: string | null;
}

export async function gravarConversaDoUsuario(
  admin: Admin,
  chave: { organizationId: string; conversationId: string; userId: string },
  mudanca: MudancaDaConversaDoUsuario,
): Promise<{ ok: boolean }> {
  const { error } = await (admin as unknown as {
    from: (t: string) => {
      upsert: (v: Record<string, unknown>, o: { onConflict: string }) => PromiseLike<{ error: unknown }>;
    };
  })
    .from("conversa_do_usuario")
    .upsert(
      {
        organization_id: chave.organizationId,
        conversation_id: chave.conversationId,
        user_id: chave.userId,
        ...mudanca,
        atualizado_em: new Date().toISOString(),
      },
      { onConflict: "conversation_id,user_id" },
    );
  return { ok: !error };
}
