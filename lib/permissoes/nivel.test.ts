import { describe, expect, it } from "vitest";

import { nivelEfetivo, teto } from "./nivel";
import { ACAO_ADICIONAR_CANAL, ACAO_RECONECTAR, recursoPorId, type Recurso } from "./recursos";
import { CARGOS } from "./tipos";

const r = (id: string): Recurso => {
  const x = recursoPorId(id);
  if (!x) throw new Error(`recurso ausente: ${id}`);
  return x;
};

describe("nivelEfetivo", () => {
  it("admin_sempre_gerenciar_mesmo_com_excecao_nenhum", () => {
    expect(nivelEfetivo(r("/app/metrics"), "admin", "nenhum", "nenhum")).toBe("gerenciar");
  });

  it("sem_linhas_vale_a_fabrica", () => {
    const inbox = r("/app/inbox");
    for (const c of CARGOS) expect(nivelEfetivo(inbox, c)).toBe(inbox.fabrica[c]);
  });

  it("padrao_da_empresa_vale_mais_que_a_fabrica", () => {
    expect(nivelEfetivo(r("/app/metrics"), "manager", "nenhum")).toBe("nenhum");
  });

  it("excecao_da_pessoa_vale_mais_que_o_padrao", () => {
    expect(nivelEfetivo(r("/app/metrics"), "manager", "nenhum", "ver")).toBe("ver");
  });

  it("nunca_acima_do_teto", () => {
    const automacoes = r("/app/settings/automacoes");
    expect(nivelEfetivo(automacoes, "agent", undefined, "gerenciar")).toBe(automacoes.fabrica.agent);
    expect(nivelEfetivo(automacoes, "agent", "gerenciar")).toBe(automacoes.fabrica.agent);
  });

  it("reconectar_e_gerenciar_para_os_quatro_cargos", () => {
    for (const c of CARGOS) expect(nivelEfetivo(r(ACAO_RECONECTAR), c)).toBe("gerenciar");
  });

  it("adicionar_canal_nenhum_para_agent_e_gerenciar_para_manager", () => {
    expect(nivelEfetivo(r(ACAO_ADICIONAR_CANAL), "agent")).toBe("nenhum");
    expect(nivelEfetivo(r(ACAO_ADICIONAR_CANAL), "viewer")).toBe("nenhum");
    expect(nivelEfetivo(r(ACAO_ADICIONAR_CANAL), "manager")).toBe("gerenciar");
  });

  it("troca_de_cargo_aplica_o_teto_do_cargo_novo", () => {
    // Exceção "gerenciar" dada quando a pessoa era Gerente; ela virou Atendente.
    const agentes = r("/app/ai/agents");
    expect(nivelEfetivo(agentes, "manager", undefined, "gerenciar")).toBe("gerenciar");
    expect(nivelEfetivo(agentes, "agent", undefined, "gerenciar")).toBe("nenhum");
  });

  it("tela_pessoal_e_fixa_nem_a_pessoa_tira", () => {
    expect(nivelEfetivo(r("/app/settings/profile"), "agent", "nenhum", "nenhum")).toBe("gerenciar");
    expect(r("/app/settings/security").fixo).toBe(true);
  });

  it("teto_sem_podeSubir_e_a_fabrica", () => {
    const k = r("/app/kanban");
    for (const c of CARGOS) expect(teto(k, c)).toBe(k.fabrica[c]);
  });
});
