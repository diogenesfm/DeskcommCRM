/**
 * Renovações: licenças e assinaturas vendidas que estão para vencer.
 * Desenho: docs/specs/renovacoes.md. A partir do gestor, a mesma régua das rotas.
 */
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { PainelDeRenovacoes } from "@/components/renovacoes/PainelDeRenovacoes";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { funcaoLigada } from "@/lib/instalacao/funcao-fechada";
import { nivelDe } from "@/lib/permissoes/ler";
import { minhasPermissoesNaPagina } from "@/lib/permissoes/ler-na-pagina";

export const metadata: Metadata = { title: "Renovações" };
export const dynamic = "force-dynamic";

export default async function RenovacoesPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(await funcaoLigada("renovacoes", activeOrg.orgId))) notFound();
  const daPlataforma = user.is_platform_admin && !user.support;
  if (!daPlataforma && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) redirect("/403");
  const p = daPlataforma ? null : await minhasPermissoesNaPagina(activeOrg.orgId);
  if (p && nivelDe(p, "/app/renovacoes") === "nenhum") redirect("/app/sem-acesso?motivo=sem_permissao");

  const t = (texto: string) => traduzir(texto, user.idioma);
  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Renovações")}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {t("Licenças e assinaturas que você vendeu e estão para vencer. A mensagem abre pronta na conversa, e só sai quando você enviar.")}
        </p>
      </header>
      <PainelDeRenovacoes />
    </div>
  );
}
