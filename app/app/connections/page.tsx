import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { supportWriteError } from "@/lib/impersonate/support";
import { ConexoesShell } from "@/components/connections/ConexoesShell";
import { ROTULO_DO_CANAL as ROTULO_DO_ROBO } from "@/lib/channels/bot/connect";
import { canalGraphParceiroLigado, GRAPH_PARTNER_LABEL } from "@/lib/channels/graph-parceiro/credentials";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { chatNoSiteLigado } from "@/lib/channels/webchat/modulo";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";
import { nivelDe } from "@/lib/permissoes/ler";
import { minhasPermissoesNaPagina } from "@/lib/permissoes/ler-na-pagina";
import { ACAO_ADICIONAR_CANAL, ACAO_RECONECTAR } from "@/lib/permissoes/recursos";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Conexões" };

export default async function ConnectionsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  // Administrador (e o da plataforma, fora do suporte) gerencia a tela inteira.
  // Os outros cargos entram só para reconectar — e o Gerente também para
  // adicionar canal — conforme a grade (docs/specs/permissoes-por-cargo.md).
  const gerencia = (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;
  let podeAdicionar = gerencia;
  if (!gerencia) {
    const p = await minhasPermissoesNaPagina(activeOrg.orgId);
    if (!p) redirect("/app/sem-acesso?motivo=permissoes_indisponiveis");
    podeAdicionar = nivelDe(p, ACAO_ADICIONAR_CANAL) === "gerenciar";
    const podeReconectar = nivelDe(p, ACAO_RECONECTAR) === "gerenciar";
    if (!podeAdicionar && !podeReconectar) redirect("/app/sem-acesso?motivo=sem_permissao");
  }
  const idioma = user.idioma;

  const key = process.env.WAHA_API_KEY;
  const wahaConfigured = Boolean(
    process.env.WAHA_API_BASE_URL && key && key !== "dev_plaintext_change_me",
  );
  const wacallsConfigured = Boolean(process.env.WACALLS_API_BASE_URL);
  // Doc 216 (A): o robô de mensagens é módulo opcional, ligado em /admin/sistema.
  const roboLigado = await moduloLigado(createAdminClient(), "canal_bot");
  // O chat no site (F2) usa a MESMA régua das rotas: instalação + desligamento por organização.
  // Sem o recorte por organização, a aba aparecia numa empresa que a própria API recusa (404).
  const chatLigado = await chatNoSiteLigado(createAdminClient(), activeOrg.orgId);

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{traduzir("Conexões", idioma)}</h1>
        <p className="text-sm text-muted-foreground">
          {traduzir(
            "Por onde seu negócio fala com o cliente. Conecte números por QR ou o número oficial da Meta, e acompanhe a saúde de cada um.",
            idioma,
          )}
        </p>
      </header>
      <ConexoesShell
        wahaConfigured={wahaConfigured}
        wacallsConfigured={wacallsConfigured}
        podeCriarAgenteDeVoz={
          ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin && !supportWriteError(user.support, activeOrg.orgId)
        }
        graphParceiro={canalGraphParceiroLigado() ? { label: GRAPH_PARTNER_LABEL } : null}
        bot={roboLigado ? { label: ROTULO_DO_ROBO } : null}
        chat={chatLigado ? { label: traduzir("Chat no site", idioma) } : null}
        soReconectar={!gerencia}
        podeAdicionar={podeAdicionar}
      />
    </div>
  );
}
