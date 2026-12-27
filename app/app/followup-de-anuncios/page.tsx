/**
 * Follow-up de anúncios: quem precisa de retorno, a situação de cada contato,
 * o relatório por canal e a auditoria semanal do atendimento.
 * Desenho: docs/specs/followup-de-anuncios.md.
 *
 * O atendente vê só a lista dele; relatório, auditoria e configuração são do gestor e do admin.
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PainelDoFollowup } from "@/components/followup-de-anuncios/PainelDoFollowup";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { lerConfig } from "@/lib/followup-de-anuncios/config";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Follow-up" };
export const dynamic = "force-dynamic";

export default async function FollowupDeAnunciosPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.agent) redirect("/403");

  const config = await lerConfig(createAdminClient(), activeOrg.orgId);
  const t = (texto: string) => traduzir(texto, user.idioma);
  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Follow-up")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {t("Quem precisa de retorno, separado pelo que fazer. Contatos com venda, agendamento ou desfecho marcado saem da lista, e quem ficou sem conversa por mais tempo que o configurado também.")}
        </p>
      </header>
      <PainelDoFollowup configInicial={{ ...config, pode_editar: activeOrg.role === "admin" }} gestor={ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager} />
    </div>
  );
}
