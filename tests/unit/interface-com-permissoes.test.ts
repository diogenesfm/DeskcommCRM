/**
 * O menu, a busca e os hubs seguem a grade de permissões
 * (docs/specs/permissoes-por-cargo.md): destino em "Não acessa" some; o resto
 * do comportamento (papel, empresa, vínculo, módulos) fica como era.
 */
import { describe, expect, it } from "vitest";

import type { MinhasPermissoes } from "@/lib/permissoes/ler";
import { canSee, destinosDaInterface, homeDaInterface } from "@/lib/navigation/interface";
import { searchable } from "@/lib/navigation/registry";

const hrefs = (p: MinhasPermissoes | null | undefined, role: "viewer" | "agent" | "manager" | "admin") =>
  destinosDaInterface(undefined, false, role, undefined, undefined, p).map((d) => d.href);

describe("menu com permissões", () => {
  it("gerente_sem_desempenho_nao_ve_no_menu", () => {
    const p: MinhasPermissoes = { cargo: "manager", cargoPadrao: { "/app/metrics": "nenhum" }, pessoa: {} };
    expect(hrefs(p, "manager")).not.toContain("/app/metrics");
    expect(hrefs(null, "manager")).toContain("/app/metrics");
    expect(searchable(false, "manager", undefined, undefined, undefined, undefined, p).map((d) => d.href)).not.toContain("/app/metrics");
  });

  it("so_ve_continua_no_menu", () => {
    const p: MinhasPermissoes = { cargo: "agent", cargoPadrao: { "/app/kanban": "ver" }, pessoa: {} };
    expect(hrefs(p, "agent")).toContain("/app/kanban");
  });

  it("atendente_ve_conexoes_por_causa_do_reconectar", () => {
    const p: MinhasPermissoes = { cargo: "agent", cargoPadrao: {}, pessoa: {} };
    expect(hrefs(p, "agent")).toContain("/app/connections");
    const semReconectar: MinhasPermissoes = {
      cargo: "agent",
      cargoPadrao: {},
      pessoa: { "/app/connections": "nenhum", "canais.reconectar": "nenhum" },
    };
    expect(hrefs(semReconectar, "agent")).not.toContain("/app/connections");
  });

  it("essenciais_nunca_somem", () => {
    const p: MinhasPermissoes = {
      cargo: "agent",
      cargoPadrao: {},
      pessoa: { "/app/settings/profile": "nenhum", "/app/settings/security": "nenhum" },
    };
    expect(hrefs(p, "agent")).toEqual(expect.arrayContaining(["/app/settings/profile", "/app/settings/security"]));
    const admin: MinhasPermissoes = { cargo: "admin", cargoPadrao: {}, pessoa: { "/app/team": "nenhum" } };
    expect(hrefs(admin, "admin")).toEqual(expect.arrayContaining(["/app/team", "/app/settings/tenant"]));
  });

  it("sem_permissoes_carregadas_vale_o_comportamento_de_hoje", () => {
    for (const role of ["viewer", "agent", "manager", "admin"] as const) {
      expect(hrefs(undefined, role)).toEqual(destinosDaInterface(undefined, false, role).map((d) => d.href));
    }
  });

  it("plataforma_nao_passa_pela_grade", () => {
    const p: MinhasPermissoes = { cargo: "agent", cargoPadrao: {}, pessoa: { "/app/kanban": "nenhum" } };
    expect(canSee({ href: "/app/kanban" }, true, "agent", p)).toBe(true);
    expect(canSee({ href: "/app/kanban" }, false, "agent", p)).toBe(false);
  });

  it("tela_inicial_nao_cai_em_destino_escondido", () => {
    const p: MinhasPermissoes = { cargo: "agent", cargoPadrao: {}, pessoa: { "/app/inbox": "nenhum" } };
    expect(homeDaInterface(undefined, false, "agent")).toBe("/app/inbox");
    expect(homeDaInterface(undefined, false, "agent", p)).not.toBe("/app/inbox");
  });
});
