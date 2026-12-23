/**
 * Que recurso da grade uma requisição toca (docs/specs/permissoes-por-cargo.md).
 *
 * Telas (`/app/...`) pelos `telas` do recurso; API (`/api/v1/...`) pelos
 * prefixos `api` (dono) e `compartilhada` (lida por outras telas: a grade só
 * decide a escrita). O prefixo mais longo vence, e prefixo só casa em fronteira
 * de segmento (`/app/tasks/planos` não captura `/app/tasks/planosX`).
 *
 * Rota sem dono não passa pela grade: continua só com a checagem de cargo de
 * sempre. A cerca em `rotas.test.ts` obriga cada pasta de `app/api/v1` a ter
 * dono ou estar aqui, com o porquê.
 */
import { ACAO_ADICIONAR_CANAL, ACAO_RECONECTAR, RECURSOS, recursoPorId, type Recurso } from "./recursos";

export const ROTAS_SEM_DONO: readonly string[] = [
  "/api/v1/admin", // administração da plataforma: `requirePlatformAdmin`, fora das empresas
  "/api/v1/agencia", // agência que atende várias empresas: decide pelo vínculo da agência
  "/api/v1/auth", // login, MFA e sessão
  "/api/v1/me", // dados da própria pessoa
  "/api/v1/notifications", // avisos da própria pessoa
  "/api/v1/figurinhas", // figurinhas salvas da própria pessoa
  "/api/v1/tenants", // troca de empresa e lista das empresas da pessoa
  "/api/v1/onboarding", // primeiros passos da empresa nova
  "/api/v1/cobranca", // plano e cobrança: só admin e permitida em empresa suspensa
  "/api/v1/modulos", // módulos ligados na instalação (leitura do menu)
  "/api/v1/system", // versão e saúde da instalação
  "/api/v1/health", // sonda de saúde, sem sessão
  "/api/v1/cron", // tarefas agendadas, autenticadas por segredo
  "/api/v1/mcp", // servidor MCP: a grade entra por ferramenta (lib/mcp)
  "/api/v1/mcp-oauth", // login OAuth do MCP
  "/api/v1/webchat", // chat do site, público
  "/api/v1/rastreio", // rastreio de campanha, público
  "/api/v1/lead-captures", // captura de lead de formulário externo, público
  "/api/v1/integrations/parceiros", // integração com o Programa de Parceiros, por token
  "/api/v1/integrations/elemental-clinic", // ponte de agenda com o Elemental Clinic, só por token
  "/api/v1/permissoes", // a própria grade: só admin, e o admin nunca é barrado por ela
  "/api/v1/attendants/presence", // presença da própria pessoa (sinal do navegador), não a tela Equipe
  "/api/v1/attendants/availability", // disponibilidade da própria pessoa no atendimento
  "/api/v1/settings/sons", // sons da campainha: todo membro lê; a escrita fica com a checagem de cargo da rota
];

export interface RecursoDaRota {
  recurso: Recurso;
  compartilhada: boolean;
  /** Rota de uma ação especial: exige "Gerencia" na ação, também no GET (o QR). */
  acao?: boolean;
}

/**
 * Rotas que respondem a uma AÇÃO, não à tela: reconectar (o próprio pedido, o
 * QR e o código de pareamento) e criar conexão. Vêm antes do mapa por prefixo,
 * que as mandaria para Conexões.
 */
const ROTAS_DE_ACAO: ReadonlyArray<{ casa: (pathname: string, method: string) => boolean; acao: string }> = [
  {
    casa: (p) => /^\/api\/v1\/channel-sessions\/[^/]+\/(reconnect|qr|pairing-code)$/.test(p),
    acao: ACAO_RECONECTAR,
  },
  { casa: (p, m) => p === "/api/v1/channel-sessions" && m.toUpperCase() === "POST", acao: ACAO_ADICIONAR_CANAL },
];

interface Entrada {
  prefixo: string;
  recurso: Recurso;
  compartilhada: boolean;
}

const ENTRADAS: readonly Entrada[] = RECURSOS.flatMap((r) => [
  ...r.telas.map((prefixo) => ({ prefixo, recurso: r, compartilhada: false })),
  ...r.api.map((prefixo) => ({ prefixo, recurso: r, compartilhada: false })),
  ...(r.compartilhada ?? []).map((prefixo) => ({ prefixo, recurso: r, compartilhada: true })),
]).sort((a, b) => b.prefixo.length - a.prefixo.length);

const casa = (pathname: string, prefixo: string) => pathname === prefixo || pathname.startsWith(`${prefixo}/`);

export function recursoDaRota(pathname: string, method = "GET"): RecursoDaRota | null {
  if (ROTAS_SEM_DONO.some((p) => casa(pathname, p))) return null;
  for (const a of ROTAS_DE_ACAO) {
    const recurso = a.casa(pathname, method) ? recursoPorId(a.acao) : undefined;
    if (recurso) return { recurso, compartilhada: false, acao: true };
  }
  const e = ENTRADAS.find((x) => casa(pathname, x.prefixo));
  return e ? { recurso: e.recurso, compartilhada: e.compartilhada } : null;
}
