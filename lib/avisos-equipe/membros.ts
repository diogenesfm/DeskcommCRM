/** A equipe que participa dos avisos e do follow-up, com as conexões de cada pessoa. */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { MembroDosAvisos } from "@/lib/avisos-equipe/pendencias";

export async function lerMembrosDosAvisos(admin: SupabaseClient, org: string): Promise<MembroDosAvisos[]> {
  const [membros, conexoes] = await Promise.all([
    admin
      .from("equipe_avisos")
      .select("id, nome, telefone, user_id, gestor, recebe_pendencias")
      .eq("organization_id", org)
      .eq("ativo", true)
      .is("arquivado_em", null)
      .order("nome"),
    admin.from("equipe_conexoes").select("membro_id, channel_session_id").eq("organization_id", org),
  ]);
  if (membros.error) throw new Error(`equipe: ${membros.error.message}`);
  if (conexoes.error) throw new Error(`conexoes: ${conexoes.error.message}`);
  const ligacoes = (conexoes.data ?? []) as { membro_id: string; channel_session_id: string }[];
  return ((membros.data ?? []) as Omit<MembroDosAvisos, "conexoes">[]).map((m) => ({
    ...m,
    conexoes: ligacoes.filter((l) => l.membro_id === m.id).map((l) => l.channel_session_id),
  }));
}
