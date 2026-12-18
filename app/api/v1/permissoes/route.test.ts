/**
 * API da grade de permissões (docs/specs/permissoes-por-cargo.md).
 * Banco em memória: duas tabelas e os vínculos, por organização.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { invalidarOrg } from "@/lib/auth/cache-curto";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/cache-curto", () => ({ invalidarOrg: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA = "22222222-2222-4222-8222-222222222222";
const AGENTE = "33333333-3333-4333-8333-333333333333";
const ADMIN2 = "44444444-4444-4444-8444-444444444444";
const DE_FORA = "55555555-5555-4555-8555-555555555555";

type Linha = Record<string, unknown>;
const db: Record<string, Linha[]> = { permissoes_do_cargo: [], permissoes_da_pessoa: [], user_organizations: [] };

function consulta(tabela: string) {
  const filtros: Array<(l: Linha) => boolean> = [];
  let modo: "select" | "delete" = "select";
  const q: Record<string, unknown> = {
    select: () => q,
    eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), q),
    is: (c: string, v: unknown) => (filtros.push((l) => (l[c] ?? null) === v), q),
    not: (c: string) => (filtros.push((l) => l[c] != null), q),
    delete: () => ((modo = "delete"), q),
    upsert: async (linha: Linha, opts: { onConflict: string }) => {
      const chaves = opts.onConflict.split(",");
      db[tabela] = (db[tabela] ?? []).filter((l) => !chaves.every((k) => l[k] === linha[k]));
      db[tabela].push(linha);
      return { error: null };
    },
    maybeSingle: async () => ({ data: (db[tabela] ?? []).find((l) => filtros.every((f) => f(l))) ?? null, error: null }),
    then: (ok: (r: unknown) => unknown) => {
      const casa = (l: Linha) => filtros.every((f) => f(l));
      if (modo === "delete") {
        db[tabela] = (db[tabela] ?? []).filter((l) => !casa(l));
        return ok({ data: null, error: null });
      }
      return ok({ data: (db[tabela] ?? []).filter(casa), error: null });
    },
  };
  return q;
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => consulta(t) }) }));

import { DELETE, GET, PUT } from "./route";
import { DELETE as DELETE_PESSOA, PUT as PUT_PESSOA } from "./pessoa/route";

const comoAdmin = (role = "admin") =>
  vi.mocked(requireRole).mockImplementation(async (min) =>
    (min === "admin" && role !== "admin"
      ? { ok: false, response: new Response(null, { status: 403 }) }
      : { ok: true, user: { id: "u-admin" }, org: { orgId: ORG, role } }) as never,
  );

const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(new URL(url, "https://crm.exemplo.test"), {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.permissoes_do_cargo = [{ organization_id: OUTRA, recurso: "/app/metrics", cargo: "manager", nivel: "nenhum" }];
  db.permissoes_da_pessoa = [];
  db.user_organizations = [
    { organization_id: ORG, user_id: AGENTE, role: "agent", revoked_at: null, accepted_at: "2026-01-01" },
    { organization_id: ORG, user_id: ADMIN2, role: "admin", revoked_at: null, accepted_at: "2026-01-01" },
    { organization_id: OUTRA, user_id: DE_FORA, role: "agent", revoked_at: null, accepted_at: "2026-01-01" },
  ];
  comoAdmin();
});

describe("/api/v1/permissoes", () => {
  it("so_admin_le_e_escreve", async () => {
    comoAdmin("manager");
    expect((await GET()).status).toBe(403);
    expect((await PUT(req("/api/v1/permissoes", "PUT", { recurso: "/app/metrics", cargo: "manager", nivel: "nenhum" }))).status).toBe(403);
  });

  it("le_so_a_propria_empresa", async () => {
    const r = await GET();
    const { data } = await r.json();
    expect(data.recursos.find((x: { id: string }) => x.id === "/app/metrics").padrao).toEqual({});
  });

  it("cargo_admin_recusado", async () => {
    const r = await PUT(req("/api/v1/permissoes", "PUT", { recurso: "/app/metrics", cargo: "admin", nivel: "nenhum" }));
    expect(r.status).toBe(422);
    expect((await r.json()).error.code).toBe("cargo_admin_fixo");
  });

  it("acima_do_teto_recusado_422", async () => {
    const r = await PUT(req("/api/v1/permissoes", "PUT", { recurso: "canais.adicionar", cargo: "agent", nivel: "gerenciar" }));
    expect(r.status).toBe(422);
    expect((await r.json()).error.code).toBe("acima_do_teto");
  });

  it("nivel_igual_a_fabrica_apaga_a_linha", async () => {
    await PUT(req("/api/v1/permissoes", "PUT", { recurso: "/app/metrics", cargo: "manager", nivel: "nenhum" }));
    expect(db.permissoes_do_cargo!.filter((l) => l.organization_id === ORG)).toHaveLength(1);
    await PUT(req("/api/v1/permissoes", "PUT", { recurso: "/app/metrics", cargo: "manager", nivel: "gerenciar" }));
    expect(db.permissoes_do_cargo!.filter((l) => l.organization_id === ORG)).toHaveLength(0);
  });

  it("voltar_a_grade_inteira", async () => {
    await PUT(req("/api/v1/permissoes", "PUT", { recurso: "/app/metrics", cargo: "manager", nivel: "nenhum" }));
    await PUT(req("/api/v1/permissoes", "PUT", { recurso: "/app/kanban", cargo: "agent", nivel: "ver" }));
    expect((await DELETE()).status).toBe(200);
    expect(db.permissoes_do_cargo!.filter((l) => l.organization_id === ORG)).toHaveLength(0);
    expect(db.permissoes_do_cargo!.filter((l) => l.organization_id === OUTRA)).toHaveLength(1);
  });

  it("audita_team_permission_changed_com_antes_e_depois", async () => {
    await PUT(req("/api/v1/permissoes", "PUT", { recurso: "/app/metrics", cargo: "manager", nivel: "ver" }));
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "team.permission_changed",
        organizationId: ORG,
        metadata: expect.objectContaining({ alvo: "cargo", cargo: "manager", recurso: "/app/metrics", antes: "gerenciar", depois: "ver" }),
      }),
    );
  });
});

describe("troca na grade vale na hora", () => {
  it("toda_escrita_derruba_o_cache_da_empresa", async () => {
    await PUT(req("/api/v1/permissoes", "PUT", { recurso: "/app/metrics", cargo: "manager", nivel: "nenhum" }));
    await DELETE();
    await PUT_PESSOA(req("/api/v1/permissoes/pessoa", "PUT", { user_id: AGENTE, recurso: "/app/kanban", nivel: "nenhum" }));
    await DELETE_PESSOA(req(`/api/v1/permissoes/pessoa?user_id=${AGENTE}&recurso=/app/kanban`, "DELETE"));
    expect(vi.mocked(invalidarOrg).mock.calls).toEqual([[ORG], [ORG], [ORG], [ORG]]);
  });
});

describe("/api/v1/permissoes/pessoa", () => {
  it("grava_e_apaga_excecao", async () => {
    const r = await PUT_PESSOA(req("/api/v1/permissoes/pessoa", "PUT", { user_id: AGENTE, recurso: "/app/kanban", nivel: "nenhum" }));
    expect(r.status).toBe(200);
    expect(db.permissoes_da_pessoa).toEqual([expect.objectContaining({ organization_id: ORG, user_id: AGENTE, nivel: "nenhum" })]);
    const d = await DELETE_PESSOA(req(`/api/v1/permissoes/pessoa?user_id=${AGENTE}&recurso=/app/kanban`, "DELETE"));
    expect(d.status).toBe(200);
    expect(db.permissoes_da_pessoa).toEqual([]);
  });

  it("excecao_para_pessoa_admin_recusada", async () => {
    const r = await PUT_PESSOA(req("/api/v1/permissoes/pessoa", "PUT", { user_id: ADMIN2, recurso: "/app/kanban", nivel: "nenhum" }));
    expect(r.status).toBe(422);
    expect((await r.json()).error.code).toBe("cargo_admin_fixo");
  });

  it("pessoa_de_outra_empresa_recusada", async () => {
    const r = await PUT_PESSOA(req("/api/v1/permissoes/pessoa", "PUT", { user_id: DE_FORA, recurso: "/app/kanban", nivel: "nenhum" }));
    expect(r.status).toBe(404);
    expect(db.permissoes_da_pessoa).toEqual([]);
  });

  it("acima_do_teto_do_cargo_da_pessoa_recusado", async () => {
    const r = await PUT_PESSOA(req("/api/v1/permissoes/pessoa", "PUT", { user_id: AGENTE, recurso: "canais.adicionar", nivel: "gerenciar" }));
    expect(r.status).toBe(422);
  });
});
