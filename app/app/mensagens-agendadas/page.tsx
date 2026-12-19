/**
 * Mensagens agendadas de todas as conversas que a pessoa enxerga, com filtros,
 * edição e cancelamento. Desenho: docs/specs/tela-de-mensagens-agendadas.md.
 *
 * A partir do Atendente, a mesma régua das rotas. Quem vê qual linha é a RLS de
 * `mensagens_agendadas` (a conversa precisa ser visível), não esta página.
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PainelDeAgendadas } from "@/components/mensagens-agendadas/PainelDeAgendadas";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { nivelDe } from "@/lib/permissoes/ler";
import { minhasPermissoesNaPagina } from "@/lib/permissoes/ler-na-pagina";

export const metadata: Metadata = { title: "Mensagens agendadas" };
export const dynamic = "force-dynamic";

export default async function MensagensAgendadasPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const daPlataforma = user.is_platform_admin && !user.support;
  if (!daPlataforma && ROLE_RANK[activeOrg.role] < ROLE_RANK.agent) redirect("/403");
  // As rotas são da Inbox (`API_DO_RECURSO`): sem ela, a lista viria recusada.
  const p = daPlataforma ? null : await minhasPermissoesNaPagina(activeOrg.orgId);
  if (p && nivelDe(p, "/app/inbox") === "nenhum") redirect("/app/sem-acesso?motivo=sem_permissao");

  const t = (texto: string) => traduzir(texto, user.idioma);
  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Mensagens agendadas")}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {t("O que está programado para sair nas conversas que você enxerga. Para agendar uma nova, abra a conversa do cliente.")}
        </p>
      </header>
      <PainelDeAgendadas />
    </div>
  );
}
