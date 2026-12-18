/**
 * Checagem de uma AÇÃO especial da grade nas rotas (docs/specs/permissoes-por-cargo.md,
 * "Reconectar e adicionar canal"). Toma o lugar de `requireRole("admin")` nas
 * rotas de canal e devolve a mesma forma (`RoleCheck`).
 *
 * 1. `requireRole("viewer")`: sessão, MFA, empresa ativa e suspensa, como
 *    qualquer rota. O Administrador da plataforma (escopo completo) entra como
 *    sempre entrou nestas rotas.
 * 2. A grade: a ação precisa estar em "Gerencia" para a pessoa (cargo, padrão
 *    da empresa e exceção). Administrador da empresa sempre passa.
 * 3. Com `canalId`: o canal tem de existir na empresa e a pessoa tem de vê-lo
 *    (`fn_acesso_ao_canal`: canal privado sem convite é 404, como no resto do
 *    produto). Reconectar uma conexão que nunca teve número é, na prática,
 *    conectar um número novo: exige também "Adicionar canal".
 *
 * Recusa audita `authz.denied`. Falha ao ler a grade fecha com 503.
 */
import type { NextResponse } from "next/server";

import { fail, type ApiError } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireRole, type RoleCheck } from "@/lib/auth/require-role";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

import { lerMinhasPermissoes, nivelDe, type MinhasPermissoes } from "./ler";
import { MENSAGEM_PERMISSOES_INDISPONIVEIS } from "./porta";
import { ACAO_ADICIONAR_CANAL, ACAO_RECONECTAR } from "./recursos";

export type AcaoDeCanal = typeof ACAO_RECONECTAR | typeof ACAO_ADICIONAR_CANAL;

export const MENSAGEM_EXIGE_ADICIONAR_CANAL =
  "Esta conexão ainda não tem número. Para conectar um número novo, peça a um Gerente ou Administrador.";

/** Por quanto tempo a troca de aparelho fica liberada depois que quem pode adicionar canal abre o QR. */
export const JANELA_DA_TROCA_DE_NUMERO_MS = 15 * 60_000;

export async function exigirAcao(
  acao: AcaoDeCanal,
  opts: { requestId?: string; canalId?: string } = {},
): Promise<RoleCheck> {
  const authz = await requireRole("viewer", { requestId: opts.requestId, resource: "channel_sessions", allowPlatformAdmin: true });
  if (!authz.ok) return authz;
  const negada = await conferirAcaoNaEmpresa(authz, acao, opts);
  return negada ? { ok: false, response: negada } : authz;
}

/**
 * Só a parte da grade e do canal, para a rota que já resolveu a pessoa e a
 * empresa sem `requireRole` (o QR, que um <img> pede). `null` = passa.
 */
export async function conferirAcaoNaEmpresa(
  quem: { user: AuthUser; org: ActiveOrg },
  acao: AcaoDeCanal,
  opts: { requestId?: string; canalId?: string } = {},
): Promise<NextResponse<ApiError> | null> {
  const { requestId, canalId } = opts;
  const { user, org } = quem;
  const t = (texto: string) => traduzir(texto, user.idioma);

  const supabase = await createClient();
  let permissoes: MinhasPermissoes | null;
  try {
    permissoes = await lerMinhasPermissoes(supabase, org.orgId);
  } catch {
    return fail("permissoes_indisponiveis", t(MENSAGEM_PERMISSOES_INDISPONIVEIS), 503, { requestId });
  }
  // `null`: Administrador da plataforma fora da empresa (o `requireRole` já o
  // aceitou por escopo) — a grade é da empresa e não o alcança.
  const ehAdmin = !permissoes || permissoes.cargo === "admin";

  const recusar = (codigo: string, mensagem: string, motivo: string) => {
    void audit({
      action: "authz.denied",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "channel_sessions",
      resourceId: canalId ?? null,
      requestId,
      metadata: { reason: motivo, acao },
    });
    return fail(codigo, mensagem, 403, { requestId });
  };

  if (!ehAdmin && nivelDe(permissoes!, acao) !== "gerenciar") {
    return recusar("sem_permissao", t("Você não tem acesso a este recurso."), "grade");
  }

  if (canalId) {
    const { data: canal } = await supabase
      .from("channel_sessions")
      .select("phone_number")
      .eq("organization_id", org.orgId)
      .eq("id", canalId)
      .maybeSingle();
    const naoAchado = () => fail("not_found", t("Canal não encontrado."), 404, { requestId });
    if (!canal) return naoAchado();
    if (!ehAdmin) {
      const { data: acesso } = await supabase.rpc("fn_acesso_ao_canal", { p_org: org.orgId, p_canal: canalId });
      const linha = (Array.isArray(acesso) ? acesso[0] : acesso) as { can_view?: boolean } | null;
      if (!linha?.can_view) return naoAchado();
      const semNumero = !(canal as { phone_number: string | null }).phone_number;
      if (acao === ACAO_RECONECTAR && semNumero && nivelDe(permissoes!, ACAO_ADICIONAR_CANAL) !== "gerenciar") {
        return recusar(
          "exige_adicionar_canal",
          t("Esta conexão ainda não tem número. Para conectar um número novo, peça a um Gerente ou Administrador."),
          "sem_numero_gravado",
        );
      }
    }
  }
  return null;
}

/**
 * Quem pode adicionar canal pode ligar OUTRO aparelho nesta conexão: a trava do
 * número (lib/channels/numero-da-reconexao.ts) aceita outro número enquanto a
 * janela vale. A rota chama isto só quando segue adiante (QR, código ou
 * reconexão de fato pedidos). Falha ao ler ou gravar só mantém a trava.
 */
export async function liberarTrocaDeNumero(orgId: string, canalId: string): Promise<void> {
  try {
    const p = await lerMinhasPermissoes(await createClient(), orgId);
    if (p && p.cargo !== "admin" && nivelDe(p, ACAO_ADICIONAR_CANAL) !== "gerenciar") return;
    await createAdminClient()
      .from("channel_sessions")
      .update({ troca_de_numero_liberada_ate: new Date(Date.now() + JANELA_DA_TROCA_DE_NUMERO_MS).toISOString() })
      .eq("organization_id", orgId)
      .eq("id", canalId);
  } catch {
    // A trava continua: outro número é recusado, como antes.
  }
}
