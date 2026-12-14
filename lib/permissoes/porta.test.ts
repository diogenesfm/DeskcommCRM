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

  it("server_action_conta_como_escrita", () => {
    const r = porta("/app/kanban", "POST", agente({ "/app/kanban": "ver" }), true);
    expect(r).toMatchObject({ passa: false, codigo: "somente_leitura" });
    // Página aberta com POST sem ser server action (formulário nativo) também escreve.
    expect(porta("/app/kanban", "GET", agente({ "/app/kanban": "ver" }), true)).toMatchObject({ passa: false });
  });

  it("compartilhada_leitura_passa_mesmo_com_nenhum", () => {
    // A Inbox lê o contato mesmo com Contatos em "Não acessa".
    expect(porta("/api/v1/contacts/1", "GET", agente({ "/app/contacts": "nenhum" }))).toEqual({ passa: true });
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
    expect(porta(CANAL, "DELETE", gerente())).toMatchObject({ passa: false, status: 403, codigo: "somente_leitura" });
  });
});
