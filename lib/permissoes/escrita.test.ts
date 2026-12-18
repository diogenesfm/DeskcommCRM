import { describe, expect, it } from "vitest";

import { linhaDoCargo, linhaDaPessoa, montarGrade, validarEscrita } from "./escrita";
import { recursoPorId } from "./recursos";

describe("validarEscrita", () => {
  it("cargo_admin_recusado", () => {
    expect(validarEscrita("/app/metrics", "admin", "nenhum")).toEqual({ ok: false, codigo: "cargo_admin_fixo" });
  });

  it("recurso_desconhecido_recusado", () => {
    expect(validarEscrita("/app/nao-existe", "agent", "ver")).toEqual({ ok: false, codigo: "recurso_desconhecido" });
  });

  it("tela_pessoal_e_fixa", () => {
    expect(validarEscrita("/app/settings/profile", "agent", "nenhum")).toEqual({ ok: false, codigo: "recurso_fixo" });
  });

  it("acima_do_teto_recusado", () => {
    expect(validarEscrita("/app/settings/automacoes", "agent", "gerenciar")).toEqual({ ok: false, codigo: "acima_do_teto" });
    expect(validarEscrita("canais.adicionar", "agent", "gerenciar")).toEqual({ ok: false, codigo: "acima_do_teto" });
  });

  it("tirar_e_sempre_permitido", () => {
    expect(validarEscrita("/app/metrics", "manager", "nenhum")).toEqual({ ok: true });
    expect(validarEscrita("canais.reconectar", "viewer", "nenhum")).toEqual({ ok: true });
  });
});

describe("linhaDoCargo e linhaDaPessoa", () => {
  it("nivel_igual_a_fabrica_apaga_a_linha", () => {
    const metrics = recursoPorId("/app/metrics")!;
    expect(linhaDoCargo("/app/metrics", "manager", metrics.fabrica.manager)).toEqual({ acao: "apagar" });
    expect(linhaDoCargo("/app/metrics", "manager", null)).toEqual({ acao: "apagar" });
    expect(linhaDoCargo("/app/metrics", "manager", "nenhum")).toEqual({ acao: "gravar", nivel: "nenhum" });
  });

  it("excecao_igual_ao_padrao_do_cargo_apaga", () => {
    expect(linhaDaPessoa("/app/kanban", "agent", "ver", "ver")).toEqual({ acao: "apagar" });
    expect(linhaDaPessoa("/app/kanban", "agent", undefined, recursoPorId("/app/kanban")!.fabrica.agent)).toEqual({ acao: "apagar" });
    expect(linhaDaPessoa("/app/kanban", "agent", "ver", "gerenciar")).toEqual({ acao: "gravar", nivel: "gerenciar" });
  });
});

describe("montarGrade", () => {
  it("recursos_com_fabrica_teto_e_padrao_e_excecoes_sem_admin", () => {
    const g = montarGrade(
      [{ recurso: "/app/metrics", cargo: "manager", nivel: "nenhum" }],
      [
        { user_id: "u-agente", recurso: "/app/kanban", nivel: "ver" },
        { user_id: "u-admin", recurso: "/app/kanban", nivel: "nenhum" },
      ],
      new Map([
        ["u-agente", "agent"],
        ["u-admin", "admin"],
      ]),
    );
    const metrics = g.recursos.find((r) => r.id === "/app/metrics")!;
    expect(metrics.padrao).toEqual({ manager: "nenhum" });
    expect(metrics.teto.admin).toBe("gerenciar");
    expect(g.recursos.some((r) => r.id === "/app/settings/profile")).toBe(false);
    // Exceção antiga de quem virou admin não aparece (e não vale).
    expect(g.excecoes).toEqual([{ user_id: "u-agente", cargo: "agent", recurso: "/app/kanban", nivel: "ver" }]);
  });
});
