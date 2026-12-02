/**
 * Avisos à equipe: cadastrar quem recebe e mandar avisos agendados, com
 * formatação, anexo e voz, para várias pessoas de uma vez.
 * Desenho: docs/specs/avisos-e-relatorios-da-equipe.md.
 *
 * Só admin, a mesma régua das rotas e da RLS de `equipe_avisos`: quem recebe
 * aviso, e por qual número, é decisão de quem administra a empresa.
 */
import { redirect } from "next/navigation";
import { PainelDeAvisos } from "@/components/avisos-equipe/PainelDeAvisos";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { COLUNAS_DA_EQUIPE, type MembroDaEquipe } from "@/lib/avisos-equipe/equipe";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Avisos à equipe" };
export const dynamic = "force-dynamic";

export default async function AvisosEquipePage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (activeOrg.role !== "admin") redirect("/403");

  const supabase = await createClient();
  const { data } = await supabase
    .from("equipe_avisos")
    .select(COLUNAS_DA_EQUIPE)
    .eq("organization_id", activeOrg.orgId)
    .is("arquivado_em", null)
    .order("empresa", { ascending: true, nullsFirst: false })
    .order("nome", { ascending: true });

  const t = (texto: string) => traduzir(texto, user.idioma);
  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto md:p-6">
      {/* Cabeçalho próprio, e não o das subtelas de Configurações: esta tela é do
          menu Atendimento, e o "Voltar para Configurações" levaria para outro lugar. */}
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Avisos à equipe")}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {t("Mande avisos, lembretes e compromissos para a equipe pelo WhatsApp desta conexão, agora ou na data marcada, para várias pessoas de uma vez.")}
        </p>
      </header>
      <PainelDeAvisos equipeInicial={(data ?? []) as MembroDaEquipe[]} />
    </div>
  );
}
