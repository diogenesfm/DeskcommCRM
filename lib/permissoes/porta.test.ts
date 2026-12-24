import { describe, expect, it } from "vitest";

import type { MinhasPermissoes } from "./ler";
import { decidirNaPorta } from "./porta";

const agente = (cargoPadrao: MinhasPermissoes["cargoPadrao"] = {}, pessoa: MinhasPermissoes["pessoa"] = {}): MinhasPermissoes => ({
  cargo: "agent",
  cargoPadrao,
  pessoa,
});

const porta = (pathname: string, method: string, permissoes: MinhasPermissoes | null | "erro", serverAction = false) =>
  decidirNaPorta({ pathname, method, serverAction, permissoes });

describe("decidirNaPorta", () => {
  it("get_com_ver_passa", () => {
    expect(porta("/app/kanban", "GET", agente({ "/app/kanban": "ver" }))).toEqual({ passa: true });
  });

  it("post_com_ver_recusa_somente_leitura_403", () => {
    expect(porta("/api/v1/imports", "POST", { cargo: "manager", cargoPadrao: { "/app/imports": "ver" }, pessoa: {} })).toEqual({
      passa: false,
      status: 403,
      codigo: "somente_leitura",
      mensagem: "Você só pode ver este recurso.",
    });
  });

  it("get_com_nenhum_recusa_sem_permissao_403", () => {
    expect(porta("/app/kanban", "GET", agente({}, { "/app/kanban": "nenhum" }))).toEqual({
      passa: false,
      status: 403,
      codigo: "sem_permissao",
      mensagem: "Você não tem acesso a este recurso.",
    });
  });

  it("server_action_pede_ver_e_formulario_nativo_pede_gerencia", () => {
    expect(porta("/app/kanban", "POST", agente({ "/app/kanban": "ver" }), true).passa).toBe(true);
    // Página com POST sem ser server action (formulário nativo) escreve.
    expect(porta("/app/kanban", "POST", agente({ "/app/kanban": "ver" }))).toMatchObject({ passa: false, codigo: "somente_leitura" });
  });

  it("compartilhada_sem_dado_de_cliente_passa_mesmo_com_nenhum", () => {
    expect(porta("/api/v1/tags", "GET", agente({ "/app/settings/tags": "nenhum" }))).toEqual({ passa: true });
    expect(porta("/api/v1/tags", "GET", "erro")).toEqual({ passa: true });
  });

  it("compartilhada_escrita_respeita_o_dono", () => {
    expect(porta("/api/v1/contacts/1", "PATCH", agente({ "/app/contacts": "ver" }))).toMatchObject({
      passa: false,
      codigo: "somente_leitura",
    });
    expect(porta("/api/v1/contacts/1", "PATCH", agente())).toEqual({ passa: true });
  });

  it("rota_sem_dono_passa", () => {
    expect(porta("/api/v1/me", "POST", agente())).toEqual({ passa: true });
    expect(porta("/api/v1/me", "POST", "erro")).toEqual({ passa: true });
  });

  it("erro_ao_ler_em_rota_mapeada_503", () => {
    expect(porta("/app/kanban", "GET", "erro")).toEqual({
      passa: false,
      status: 503,
      codigo: "permissoes_indisponiveis",
      mensagem: "Não foi possível conferir suas permissões agora. Tente de novo em instantes.",
    });
  });

  it("nao_membro_passa_porque_a_rota_ja_recusa", () => {
    expect(porta("/app/kanban", "GET", null)).toEqual({ passa: true });
  });

  it("admin_passa_sempre", () => {
    const admin: MinhasPermissoes = { cargo: "admin", cargoPadrao: {}, pessoa: { "/app/team": "nenhum" } };
    expect(porta("/api/v1/team/x", "DELETE", admin)).toEqual({ passa: true });
    expect(porta("/app/team", "GET", admin)).toEqual({ passa: true });
  });

  it("head_conta_como_leitura_e_options_passa", () => {
    expect(porta("/app/kanban", "HEAD", agente({ "/app/kanban": "ver" }))).toEqual({ passa: true });
    expect(porta("/api/v1/imports", "OPTIONS", agente({}, { "/app/imports": "nenhum" }))).toEqual({ passa: true });
  });
});

describe("decidirNaPorta: \"Não acessa\" também fecha a leitura dos dados de clientes", () => {
  const ID = "0b6f3c1e-2a4d-4e8f-9c1a-3d5e7f9a1b2c";
  const recusado = { passa: false, status: 403, codigo: "sem_permissao" };
  const sem = (...telas: string[]) => agente({}, Object.fromEntries(telas.map((t) => [t, "nenhum" as const])));

  it.each([
    ["/app/contacts", "/api/v1/contacts"],
    ["/app/contacts", "/api/v1/contacts/export"],
    ["/app/contacts", "/api/v1/contacts/duplicates"],
    ["/app/inbox", "/api/v1/conversations"],
    ["/app/inbox", `/api/v1/conversations/${ID}/messages`],
    ["/app/inbox", `/api/v1/messages/${ID}/media`],
    ["/app/inbox", "/api/v1/ai/replies"],
    ["/app/kanban", "/api/v1/leads"],
    ["/app/kanban", "/api/v1/leads/at-risk"],
    ["/app/kanban", `/api/v1/pipelines/${ID}/board`],
    ["/app/kanban", `/api/v1/pipelines/${ID}/leads`],
    ["/app/kanban", `/api/v1/pipelines/${ID}/negocios`],
    ["/app/agenda", "/api/v1/agenda/agendamentos"],
    ["/app/agenda", `/api/v1/agenda/agendamentos/${ID}`],
    ["/app/agenda", "/api/v1/agenda/painel-do-dia"],
    ["/app/agenda", "/api/v1/agenda/datas-dos-negocios"],
    ["/app/agenda", "/api/v1/agenda/vinculos"],
    ["/app/tasks", "/api/v1/tasks"],
    ["/app/proposals", `/api/v1/proposals/${ID}`],
    ["/app/ai/cases", "/api/v1/ai/cases"],
  ])("sem %s não lê %s", (tela, rota) => {
    expect(porta(rota, "GET", sem(tela))).toMatchObject(recusado);
    expect(porta(rota, "GET", agente({ [tela]: "ver" }))).toEqual({ passa: true });
    expect(porta(rota, "GET", agente())).toEqual({ passa: true });
    expect(porta(rota, "GET", "erro")).toMatchObject({ passa: false, status: 503 });
  });

  it("a_ficha_do_cliente_da_conversa_continua_na_inbox", () => {
    // Sem a tela Contatos, quem atende segue vendo a ficha de quem está atendendo.
    expect(porta(`/api/v1/contacts/${ID}`, "GET", sem("/app/contacts"))).toEqual({ passa: true });
    expect(porta(`/api/v1/contacts/${ID}/crm-summary`, "GET", sem("/app/contacts"))).toEqual({ passa: true });
    expect(porta(`/api/v1/leads/${ID}`, "GET", sem("/app/kanban"))).toEqual({ passa: true });
  });

  it("sem_nenhuma_tela_que_mostre_a_ficha_o_item_tambem_fecha", () => {
    const p = sem("/app/contacts", "/app/inbox", "/app/kanban", "/app/agenda", "/app/proposals", "/app/calls", "/app/cold-call", "/app/people");
    expect(porta(`/api/v1/contacts/${ID}`, "GET", p)).toMatchObject(recusado);
    expect(porta(`/api/v1/leads/${ID}/timeline`, "GET", p)).toMatchObject(recusado);
  });

  it.each([
    ["/app/contacts", "/api/v1/contacts/campos-de-contato"],
    ["/app/contacts", "/api/v1/contacts/cep"],
    ["/app/contacts", "/api/v1/contact-tags"],
    ["/app/inbox", "/api/v1/conversations/counts"],
    ["/app/kanban", "/api/v1/pipelines"],
    ["/app/kanban", `/api/v1/pipelines/${ID}/stages`],
    ["/app/agenda", "/api/v1/agenda/tipos"],
    ["/app/agenda", "/api/v1/agenda/pessoas"],
    ["/app/team", "/api/v1/team"],
  ])("sem %s a configuração %s segue legível", (tela, rota) => {
    expect(porta(rota, "GET", sem(tela))).toEqual({ passa: true });
  });
});

describe("decidirNaPorta nas rotas de canal", () => {
  const CANAL = "/api/v1/channel-sessions/0b6f3c1e-2a4d-4e8f-9c1a-3d5e7f9a1b2c";
  const gerente = (pessoa: MinhasPermissoes["pessoa"] = {}): MinhasPermissoes => ({ cargo: "manager", cargoPadrao: {}, pessoa });
  const leitor: MinhasPermissoes = { cargo: "viewer", cargoPadrao: {}, pessoa: {} };

  it("atendente_reconecta_e_le_o_qr", () => {
    expect(porta(`${CANAL}/reconnect`, "POST", agente())).toEqual({ passa: true });
    expect(porta(`${CANAL}/qr`, "GET", agente())).toEqual({ passa: true });
    expect(porta(`${CANAL}/pairing-code`, "POST", agente())).toEqual({ passa: true });
  });

  it("somente_leitura_reconecta", () => {
    expect(porta(`${CANAL}/reconnect`, "POST", leitor)).toEqual({ passa: true });
  });

  it("reconectar_passa_mesmo_com_conexoes_em_nenhum", () => {
    const p = agente({}, { "/app/connections": "nenhum" });
    expect(porta(`${CANAL}/reconnect`, "POST", p)).toEqual({ passa: true });
    expect(porta("/api/v1/channel-sessions", "GET", p)).toEqual({ passa: true });
    expect(porta("/app/connections", "GET", p)).toEqual({ passa: true });
  });

  it("excecao_tira_reconectar_de_uma_pessoa", () => {
    const p = agente({}, { "canais.reconectar": "nenhum" });
    expect(porta(`${CANAL}/reconnect`, "POST", p)).toMatchObject({ passa: false, status: 403, codigo: "sem_permissao" });
    expect(porta(`${CANAL}/qr`, "GET", p)).toMatchObject({ passa: false, status: 403 });
  });

  it("sem_reconectar_nem_conexoes_some_a_tela", () => {
    const p = agente({}, { "/app/connections": "nenhum", "canais.reconectar": "nenhum" });
    expect(porta("/app/connections", "GET", p)).toMatchObject({ passa: false, codigo: "sem_permissao" });
  });

  it("atendente_nao_cria_conexao_403", () => {
    expect(porta("/api/v1/channel-sessions", "POST", agente())).toMatchObject({ passa: false, status: 403 });
  });

  it("gerente_cria_conexao", () => {
    expect(porta("/api/v1/channel-sessions", "POST", gerente())).toEqual({ passa: true });
  });

  it("gerente_sem_adicionar_canal_nao_cria", () => {
    expect(porta("/api/v1/channel-sessions", "POST", gerente({ "canais.adicionar": "nenhum" }))).toMatchObject({ passa: false, status: 403 });
  });

  it("gerente_nao_apaga_conexao_403", () => {
    // Sem linha na grade quem recusa é a rota (requireRole("admin") no DELETE);
    // com a tela Conexões gravada em "Só vê", a porta também recusa.
    expect(porta(CANAL, "DELETE", gerente()).passa).toBe(true);
    expect(porta(CANAL, "DELETE", { ...gerente(), cargoPadrao: { "/app/connections": "ver" } })).toMatchObject({
      passa: false,
      status: 403,
      codigo: "somente_leitura",
    });
  });
});

describe("decidirNaPorta: a fábrica não fecha rota que o cargo já usa (revisão C2)", () => {
  const como = (cargo: MinhasPermissoes["cargo"], cargoPadrao: MinhasPermissoes["cargoPadrao"] = {}, pessoa: MinhasPermissoes["pessoa"] = {}) =>
    ({ cargo, cargoPadrao, pessoa }) as MinhasPermissoes;

  it("sem_linha_na_grade_a_rota_decide_pelo_cargo_dela", () => {
    expect(porta("/api/v1/attendants/sectors", "POST", como("manager")).passa).toBe(true);
    expect(porta("/api/v1/vendas", "POST", como("agent")).passa).toBe(true);
    expect(porta("/api/v1/voice/calls/1/accept", "POST", como("agent")).passa).toBe(true);
    expect(porta("/api/v1/phone-numbers", "POST", como("manager")).passa).toBe(true);
    expect(porta("/api/v1/messages/1/texto-retido", "POST", como("viewer")).passa).toBe(true);
  });

  it("linha_do_cargo_continua_tirando_acesso", () => {
    expect(porta("/api/v1/vendas", "POST", como("agent", { "/app/vendas": "ver" }))).toMatchObject({ passa: false, codigo: "somente_leitura" });
    expect(porta("/api/v1/vendas", "GET", como("agent", { "/app/vendas": "nenhum" }))).toMatchObject({ passa: false, codigo: "sem_permissao" });
  });

  it("excecao_da_pessoa_continua_tirando_acesso", () => {
    expect(porta("/api/v1/vendas", "POST", como("agent", {}, { "/app/vendas": "ver" }))).toMatchObject({ passa: false });
  });

  it("presenca_e_disponibilidade_nao_seguem_a_tela_equipe", () => {
    const semEquipe = como("agent", { "/app/team": "nenhum" });
    expect(porta("/api/v1/attendants/presence", "POST", semEquipe).passa).toBe(true);
    expect(porta("/api/v1/attendants/availability/1", "PATCH", semEquipe).passa).toBe(true);
  });

  it("acao_de_canal_segue_a_fabrica", () => {
    expect(porta("/api/v1/channel-sessions", "POST", como("agent")).passa).toBe(false);
    expect(porta("/api/v1/channel-sessions/1/reconnect", "POST", como("viewer")).passa).toBe(true);
  });
});

describe("decidirNaPorta: ações do shell em tela \"Só vê\" (revisão C3)", () => {
  it("server_action_passa_em_tela_so_ve", () => {
    // Sair da conta, trocar de empresa, idioma e menu são server actions na URL da tela.
    expect(porta("/app/inbox", "POST", agente({ "/app/inbox": "ver" }), true).passa).toBe(true);
  });

  it("server_action_em_tela_sem_acesso_continua_recusada", () => {
    expect(porta("/app/inbox", "POST", agente({ "/app/inbox": "nenhum" }), true)).toMatchObject({ passa: false, codigo: "sem_permissao" });
  });
});
