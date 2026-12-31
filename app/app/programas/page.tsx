/** Programas: o que a empresa instala, e o que os clientes pediram e ainda não há. Desenho: docs/specs/lista-de-programas.md. */
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { PainelDeProgramas } from "@/components/programas/PainelDeProgramas";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { funcaoLigada } from "@/lib/instalacao/funcao-fechada";
import { nivelDe } from "@/lib/permissoes/ler";
import { minhasPermissoesNaPagina } from "@/lib/permissoes/ler-na-pagina";

export const metadata: Metadata = { title: "Programas" };
export const dynamic = "force-dynamic";

export default async function ProgramasPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(await funcaoLigada("programas", activeOrg.orgId))) notFound();
  const daPlataforma = user.is_platform_admin && !user.support;
  if (!daPlataforma && ROLE_RANK[activeOrg.role] < ROLE_RANK.agent) redirect("/403");
  const p = daPlataforma ? null : await minhasPermissoesNaPagina(activeOrg.orgId);
  if (p && nivelDe(p, "/app/programas") === "nenhum") redirect("/app/sem-acesso?motivo=sem_permissao");

  const t = (texto: string) => traduzir(texto, user.idioma);
  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Programas")}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {t("O que a empresa instala, com versões e valor. Na conversa, abra Mais ações e Procurar programa.")}
        </p>
      </header>
      <PainelDeProgramas />
    </div>
  );
}
