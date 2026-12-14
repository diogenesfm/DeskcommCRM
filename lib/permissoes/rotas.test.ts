import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { RECURSOS } from "./recursos";
import { ROTAS_SEM_DONO, recursoDaRota } from "./rotas";

describe("recursoDaRota", () => {
  it("inbox_mapeia_para_o_recurso_da_inbox", () => {
    expect(recursoDaRota("/app/inbox")?.recurso.id).toBe("/app/inbox");
    expect(recursoDaRota("/app/inbox/abc-123")?.recurso.id).toBe("/app/inbox");
    expect(recursoDaRota("/api/v1/mensagens-agendadas/xyz")?.recurso.id).toBe("/app/inbox");
  });

  it("prefixo_mais_longo_vence", () => {
    expect(recursoDaRota("/app/settings/tenant/proposals/modelos/1")?.recurso.id).toBe("/app/settings/tenant/proposals/modelos");
    expect(recursoDaRota("/app/settings/tenant/proposals")?.recurso.id).toBe("/app/settings/tenant/proposals");
    expect(recursoDaRota("/app/settings/tenant")?.recurso.id).toBe("/app/settings/tenant");
    expect(recursoDaRota("/api/v1/agenda/lista-de-espera/1")?.recurso.id).toBe("/app/agenda/lista-de-espera");
    expect(recursoDaRota("/api/v1/agenda/agendamentos")?.recurso.id).toBe("/app/agenda");
  });

  it("nao_confunde_prefixo_parcial", () => {
    // `/app/tasks/planos` não pode capturar `/app/tasks/planosX`, e `/api/v1/team`
    // não pode capturar `/api/v1/teams`.
    expect(recursoDaRota("/app/tasks/planosX")?.recurso.id).toBe("/app/tasks");
    expect(recursoDaRota("/api/v1/teams")).toBeNull();
  });

  it("contatos_e_compartilhada", () => {
    const r = recursoDaRota("/api/v1/contacts/1");
    expect(r?.recurso.id).toBe("/app/contacts");
    expect(r?.compartilhada).toBe(true);
    expect(recursoDaRota("/app/contacts")?.compartilhada).toBe(false);
    expect(recursoDaRota("/api/v1/imports")?.compartilhada).toBe(false);
  });

  it("rota_sem_dono_devolve_null", () => {
    expect(recursoDaRota("/api/v1/auth/session")).toBeNull();
    expect(recursoDaRota("/api/v1/me")).toBeNull();
    expect(recursoDaRota("/api/v1/permissoes")).toBeNull();
    expect(recursoDaRota("/app")).toBeNull();
    expect(recursoDaRota("/login")).toBeNull();
  });

  it("toda_pasta_de_app_api_v1_tem_dono_ou_esta_em_rotas_sem_dono", () => {
    const raiz = path.join(process.cwd(), "app", "api", "v1");
    const pastas = fs.readdirSync(raiz, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    const prefixosDeDono = RECURSOS.flatMap((r) => [...r.api, ...(r.compartilhada ?? [])]);
    const coberta = (p: string) =>
      [...prefixosDeDono, ...ROTAS_SEM_DONO].some((x) => x === `/api/v1/${p}` || x.startsWith(`/api/v1/${p}/`));
    expect(pastas.filter((p) => !coberta(p))).toEqual([]);
  });
});
