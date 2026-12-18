import { describe, expect, it } from "vitest";

import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { NAV_CATALOG } from "@/lib/navigation/catalogo";

import { RECURSOS, recursoPorId } from "./recursos";
import { CARGOS } from "./tipos";

describe("cerca: recursos da grade", () => {
  it("todo_destino_do_catalogo_tem_recurso", () => {
    const sem = NAV_CATALOG.filter((d) => d.href.startsWith("/app") && !recursoPorId(d.href)).map((d) => d.href);
    expect(sem).toEqual([]);
  });

  it("ids_unicos", () => {
    const ids = RECURSOS.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("fabrica_do_admin_e_gerenciar", () => {
    for (const r of RECURSOS) expect(r.fabrica.admin, r.id).toBe("gerenciar");
  });

  it("fabrica_nunca_abre_o_que_o_minRole_fecha", () => {
    for (const d of NAV_CATALOG) {
      if (!d.href.startsWith("/app") || d.href === "/app/connections") continue;
      const rec = recursoPorId(d.href)!;
      const min = ((d as { minRole?: Role }).minRole ?? "viewer") as Role;
      for (const c of CARGOS) {
        if (rec.fabrica[c] !== "nenhum") expect(ROLE_RANK[c] >= ROLE_RANK[min], `${d.href} ${c}`).toBe(true);
      }
    }
  });

  it("somente_leitura_so_gerencia_telas_pessoais_e_reconectar", () => {
    const gerencia = RECURSOS.filter((r) => r.fabrica.viewer === "gerenciar").map((r) => r.id).sort();
    expect(gerencia).toEqual(
      [
        "/app/ajuda",
        "/app/settings/aplicativo",
        "/app/settings/notifications",
        "/app/settings/profile",
        "/app/settings/security",
        "canais.reconectar",
      ].sort(),
    );
  });

  it("conexoes_todos_veem_e_so_admin_gerencia", () => {
    expect(recursoPorId("/app/connections")!.fabrica).toEqual({
      viewer: "ver",
      agent: "ver",
      manager: "ver",
      admin: "gerenciar",
    });
  });

  it("acoes_especiais_pertencem_a_conexoes", () => {
    expect(recursoPorId("canais.reconectar")!.pai).toBe("/app/connections");
    expect(recursoPorId("canais.adicionar")!.pai).toBe("/app/connections");
  });
});
