import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { lerCaixas, lerContexto, lerLinhas } from "@/lib/conversas-diarias/calculo";
import { traduzir } from "@/lib/i18n/dicionario";
import { diaNoFuso } from "@/lib/operacao/regras";
import { createAdminClient } from "@/lib/supabase/admin";

import { Configuracao, type EtapaDoFunil } from "./_components/Configuracao";
import { ConversasDiarias } from "./_components/ConversasDiarias";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Conversas diárias" };

/** Quanto histórico a tela lê: o teto de 1.000 linhas por leitura com folga. */
const DIAS_DE_HISTORICO = 900;

/**
 * Conversas diárias (docs/specs/conversas-diarias.md), manager+, a régua da RLS
 * de `conversas_diarias`. O administrador liga e configura aqui mesmo, então a
 * tela abre também com a métrica desligada.
 */
export default async function ConversasDiariasPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) redirect("/403");
  const t = (texto: string) => traduzir(texto, user.idioma);
  const isAdmin = ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;

  // Serviço com a organização da sessão escrita em cada leitura.
  const db = createAdminClient();
  const ctx = await lerContexto(db, activeOrg.orgId);
  const hoje = diaNoFuso(new Date(), ctx.fuso);
  const desde = new Date(Date.parse(`${hoje}T00:00:00Z`) - DIAS_DE_HISTORICO * 86_400_000).toISOString().slice(0, 10);
  const [linhas, caixas, etapas, conhecidos] = await Promise.all([
    lerLinhas(db, activeOrg.orgId, desde, hoje),
    isAdmin ? lerCaixas(db, activeOrg.orgId) : [],
    isAdmin
      ? db
          .from("crm_stages")
          .select("id, name, is_won, pipeline:crm_pipelines!inner(name)")
          .eq("organization_id", activeOrg.orgId)
          .order("position", { ascending: true })
          .limit(300)
      : { data: [] },
    isAdmin
      ? db.from("contatos_conhecidos").select("chave_hash", { count: "exact", head: true }).eq("organization_id", activeOrg.orgId)
      : { count: 0 },
  ]);

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4 md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Conversas diárias")}</h1>
        <p className="text-sm text-text-muted">
          {t("Conversas com pelo menos uma mensagem no dia. Grupos e equipe ficam de fora.")}
        </p>
      </header>
      {!ctx.config.ligada && (
        <p className="rounded-md border border-border bg-surface px-4 py-3 text-sm" data-testid="metrica-desligada">
          {isAdmin
            ? t("A contagem está desligada nesta empresa. Ligue na configuração, no fim da página.")
            : t("A contagem está desligada nesta empresa. Peça a um administrador para ligar.")}
        </p>
      )}
      {(ctx.config.ligada || linhas.length > 0) && (
        <ConversasDiarias linhas={linhas} hoje={hoje} fuso={ctx.fuso} isAdmin={isAdmin} />
      )}
      {isAdmin && (
        <Configuracao
          inicial={ctx.config}
          caixas={caixas.map(({ id, nome, ids }) => ({ id, nome, ids }))}
          etapas={(etapas.data ?? []) as unknown as EtapaDoFunil[]}
          conhecidos={conhecidos.count ?? 0}
        />
      )}
    </div>
  );
}
