/**
 * Os recursos da grade de permissões e o padrão de fábrica de cada cargo
 * (docs/specs/permissoes-por-cargo.md).
 *
 * Um recurso é um destino do catálogo de navegação (`lib/navigation/catalogo.ts`,
 * id = href canônico) ou uma AÇÃO ESPECIAL que não é tela (`canais.reconectar`,
 * `canais.adicionar`). A lista sai do catálogo, então destino novo vira recurso
 * novo sozinho, com a fábrica pela regra abaixo.
 *
 * Fábrica:
 * - "ver" para quem passa no `minRole` do destino;
 * - "gerenciar" a partir de `GERENCIA_MINIMA[href]`, ou, sem entrada, do maior
 *   entre o `minRole` e o Atendente ("Somente leitura" é, por definição, quem
 *   não escreve). As telas pessoais (perfil, segurança...) são de todos.
 *
 * A grade só TIRA o que a rota já dá: a porta central (`proxy.ts`) roda antes da
 * checagem de cargo de cada rota, que continua lá. Uma fábrica generosa demais
 * erra o rótulo da tela, nunca abre uma rota. Subir acima da fábrica só existe
 * onde o recurso declara `podeSubir`.
 */
import { NAV_CATALOG, NAV_GROUPS, type NavMetadata } from "@/lib/navigation/catalogo";
import { ROLE_RANK, type Role } from "@/lib/auth/types";

import { CARGOS, type Cargo, type Nivel } from "./tipos";

export interface Recurso {
  id: string;
  rotulo: string;
  /** Rótulo do grupo do menu (Atendimento, CRM, ...). */
  grupo: string;
  /** Caminhos de tela que o recurso cobre (prefixo). */
  telas: readonly string[];
  /** Prefixos de `/api/v1` que o recurso é DONO (leitura e escrita). */
  api: readonly string[];
  /** Prefixos de `/api/v1` lidos por outras telas: a grade decide só a escrita. */
  compartilhada?: readonly string[];
  fabrica: Record<Cargo, Nivel>;
  /** Até onde o cargo pode SUBIR acima da fábrica. Ausente = não sobe. */
  podeSubir?: Partial<Record<Cargo, Nivel>>;
  /** Ação especial: o recurso-tela a que ela pertence. */
  pai?: string;
  /** Tela pessoal (perfil, segurança...): fora da grade, vale sempre a fábrica. */
  fixo?: boolean;
}

export const ACAO_RECONECTAR = "canais.reconectar";
export const ACAO_ADICIONAR_CANAL = "canais.adicionar";

const TELAS_PESSOAIS: readonly string[] = [
  "/app/settings/profile",
  "/app/settings/security",
  "/app/settings/notifications",
  "/app/settings/aplicativo",
  "/app/ajuda",
];

/** Menor cargo que GERENCIA, quando a regra geral daria um cargo baixo demais. */
const GERENCIA_MINIMA: Readonly<Record<string, Role>> = {
  "/app/team": "admin",
  "/app/connections": "admin",
  "/app/extensions": "admin",
  "/app/integracao-dados": "admin",
  "/app/settings/tenant/agenda": "manager",
  "/app/settings/tenant/financeiro": "manager",
  "/app/campaigns": "manager",
  "/app/products": "manager",
  "/app/renovacoes": "manager",
  "/app/programas": "manager",
  "/app/servicos": "manager",
  "/app/tasks/planos": "manager",
  "/app/metrics": "manager",
  "/app/activities": "manager",
  "/app/faturamento": "manager",
  "/app/vendas": "manager",
  "/app/honorarios": "manager",
  "/app/operacao": "manager",
};

const v1 = (...p: string[]) => p.map((x) => `/api/v1/${x}`);

/** O que cada tela usa da API. Sem entrada = a tela não é dona de nenhuma rota. */
const API_DO_RECURSO: Readonly<Record<string, { api?: string[]; compartilhada?: string[] }>> = {
  "/app/inbox": {
    api: v1("mensagens-agendadas", "assinaturas-temporarias", "demandas"),
    compartilhada: v1("conversations", "messages", "conversation-tags", "ai/replies"),
  },
  "/app/followup-de-anuncios": { api: v1("followup-de-anuncios") },
  "/app/agenda": { compartilhada: v1("agenda") },
  "/app/agenda/lista-de-espera": { api: v1("agenda/lista-de-espera") },
  "/app/agenda/avisos": { api: v1("agenda/aviso") },
  "/app/templates": { compartilhada: v1("message-templates", "message-template-groups") },
  "/app/avisos-equipe": { api: v1("avisos-equipe", "equipe-avisos", "relatorios-da-equipe", "avisos-de-pendencia", "avisos") },
  "/app/kanban": { compartilhada: v1("leads", "pipelines") },
  "/app/campaigns": { api: v1("campaigns", "campaign-templates", "campaign-suppressions", "settings/campanhas") },
  "/app/renovacoes": { api: v1("renovacoes") },
  // Procurar e solicitar na conversa são de `conversations`: o atendente grava sem gerenciar a lista.
  "/app/programas": { api: v1("programas") },
  "/app/contacts": { compartilhada: v1("contacts", "contact-tags") },
  "/app/companies": { api: v1("companies", "company-people") },
  "/app/people": { api: v1("people") },
  "/app/tasks": { compartilhada: v1("tasks") },
  "/app/tasks/planos": { api: v1("settings/task-plans") },
  "/app/calls": { api: v1("calls", "voice/calls") },
  "/app/cold-call": { api: v1("cold-call") },
  "/app/products": { compartilhada: v1("products", "tabelas-de-valores", "settings/catalogo") },
  "/app/servicos": { compartilhada: v1("servicos") },
  "/app/imports": { api: v1("imports") },
  "/app/proposals": { compartilhada: v1("proposals") },
  "/app/settings/tenant/agenda": { api: v1("agenda/configuracao", "agenda/tipos", "agenda/horarios-livres", "settings/agenda-apresentacao") },
  "/app/settings/tenant/proposals": { api: v1("settings/proposals") },
  "/app/settings/tenant/proposals/modelos": { api: v1("settings/proposal-templates") },
  "/app/comandas": { api: v1("financeiro/comandas") },
  "/app/settings/tenant/financeiro": { api: v1("financeiro") },
  "/app/ai/agents": { api: v1("ai/agents", "ai/guardrail-layers", "ai/style-adjustments", "ai/automatico-ativo") },
  "/app/ai/followups": { api: v1("ai/followups", "ai/followup-flows") },
  "/app/ai/routers": { api: v1("ai/routers", "ai/routing-results", "settings/routing") },
  "/app/ai/credentials": { api: v1("ai/credentials", "ai/credit-health") },
  "/app/ai/providers": { api: v1("ai/providers", "ai/jev", "ai/mapas", "ai/voz") },
  "/app/ai/knowledge/sources": { api: v1("ai/knowledge") },
  "/app/ai/memory": { api: v1("ai/memory") },
  "/app/ai/skills": { api: v1("ai/skills") },
  "/app/ai/cases": { compartilhada: v1("ai/cases") },
  "/app/ai/inbox": { api: v1("ai/inbox") },
  "/app/ai/runs": { api: v1("ai/runs", "ai/turn-traces") },
  "/app/ai/usage": { api: v1("ai/usage", "ai/budget", "ai/saldo", "ai/pacing") },
  "/app/ai/evolution": { api: v1("ai/evolution", "ai/operator-metrics") },
  "/app/connections": {
    compartilhada: v1("channel-sessions", "channels", "channel-schedules", "phone-numbers", "voice/events", "voice/opt-in", "voice/sessions"),
  },
  "/app/integrations/amigo": { api: v1("integrations/amigo") },
  "/app/integrations/nuvemshop": { api: v1("integrations/nuvemshop") },
  "/app/webhooks": { api: v1("webhooks", "webhook-sources") },
  "/app/cadencias": { api: v1("cadencias") },
  "/app/honorarios": { api: v1("honorarios") },
  "/app/vendas": { api: v1("vendas") },
  "/app/metrics": { api: v1("metrics", "reports") },
  "/app/ads/meta": { api: v1("ads/meta", "anuncios/meta") },
  "/app/ads/google": { api: v1("anuncios/google", "plataformas-de-anuncio/google") },
  "/app/operacao": { api: v1("operacao") },
  "/app/conversas-diarias": { api: v1("conversas-diarias") },
  "/app/audit": { api: v1("audit") },
  "/app/team": { compartilhada: v1("team", "attendants") },
  "/app/settings/atendimento": {
    api: v1("settings/atendimento", "settings/assinatura"),
    // O atendente lê a chave para enviar na conversa; só administrador grava (a rota cobra).
    compartilhada: v1("settings/chave-pix"),
  },
  "/app/settings/automacoes": { api: v1("automation-rules") },
  // As cores das categorias se editam na tela Etiquetas; a Inbox lê (compartilhada).
  "/app/settings/tags": { compartilhada: v1("tags", "settings/cores-das-categorias") },
  "/app/settings/links-de-contato": { api: v1("settings/links-de-contato") },
  "/app/settings/conversoes": { api: v1("conversions") },
  "/app/settings/marca": { api: v1("marca") },
  "/app/lgpd/requests": { api: v1("lgpd", "settings/art15") },
  "/app/settings/api-tokens": { api: v1("settings/api-tokens") },
  "/app/settings/voip-trunk": { api: v1("voip") },
  "/app/extensions": { api: v1("extensions") },
  "/app/integracao-dados": { api: v1("external-db") },
  "/app/prospecting": { api: v1("prospecting", "settings/prospeccao") },
};

function nivelPorRegra(cargo: Cargo, minVer: Role, minGerenciar: Role): Nivel {
  const r = ROLE_RANK[cargo];
  if (r >= ROLE_RANK[minGerenciar]) return "gerenciar";
  if (r >= ROLE_RANK[minVer]) return "ver";
  return "nenhum";
}

function fabricaDaTela(href: string, minRole: Role): Record<Cargo, Nivel> {
  const minVer = minRole;
  const pessoal = TELAS_PESSOAIS.includes(href);
  const regra: Role = ROLE_RANK[minRole] >= ROLE_RANK.agent ? minRole : "agent";
  const minGerenciar = pessoal ? minRole : (GERENCIA_MINIMA[href] ?? regra);
  const f = {} as Record<Cargo, Nivel>;
  for (const c of CARGOS) f[c] = c === "admin" ? "gerenciar" : nivelPorRegra(c, minVer, minGerenciar);
  return f;
}

const rotuloDoGrupo = new Map(NAV_GROUPS.map((g) => [g.id, g.label] as const));

/** O `minRole` efetivo da tela Conexões na grade: todos veem (para reconectar). */
const MIN_ROLE_NA_GRADE: Readonly<Record<string, Role>> = { "/app/connections": "viewer" };

const recursosDeTela: Recurso[] = (NAV_CATALOG as readonly NavMetadata[]).filter((d) => d.href.startsWith("/app")).map((d) => {
  const minRole = MIN_ROLE_NA_GRADE[d.href] ?? ((d.minRole ?? "viewer") as Role);
  const api = API_DO_RECURSO[d.href];
  return {
    id: d.href,
    rotulo: d.label,
    grupo: rotuloDoGrupo.get(d.group) ?? d.group,
    telas: [d.href],
    api: api?.api ?? [],
    ...(api?.compartilhada ? { compartilhada: api.compartilhada } : {}),
    fabrica: fabricaDaTela(d.href, minRole),
    ...(TELAS_PESSOAIS.includes(d.href) ? { fixo: true } : {}),
  };
});

const conexoes = recursosDeTela.find((r) => r.id === "/app/connections");

const acoesEspeciais: Recurso[] = [
  {
    id: ACAO_RECONECTAR,
    rotulo: "Reconectar canais",
    grupo: conexoes?.grupo ?? "Canais",
    telas: [],
    api: [],
    fabrica: { viewer: "gerenciar", agent: "gerenciar", manager: "gerenciar", admin: "gerenciar" },
    pai: "/app/connections",
  },
  {
    id: ACAO_ADICIONAR_CANAL,
    rotulo: "Adicionar canal",
    grupo: conexoes?.grupo ?? "Canais",
    telas: [],
    api: [],
    fabrica: { viewer: "nenhum", agent: "nenhum", manager: "gerenciar", admin: "gerenciar" },
    pai: "/app/connections",
  },
];

/** Uma tela aparece uma vez só (o catálogo pode repetir href em atalhos). */
function semRepetir(lista: Recurso[]): Recurso[] {
  const vistos = new Set<string>();
  return lista.filter((r) => (vistos.has(r.id) ? false : (vistos.add(r.id), true)));
}

export const RECURSOS: readonly Recurso[] = semRepetir([...recursosDeTela, ...acoesEspeciais]);

const PORID = new Map(RECURSOS.map((r) => [r.id, r] as const));

export function recursoPorId(id: string): Recurso | undefined {
  return PORID.get(id);
}
