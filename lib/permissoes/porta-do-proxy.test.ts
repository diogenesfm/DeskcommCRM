import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auditado = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (e: unknown) => auditado(e) }));

import { esquecerTudo } from "@/lib/auth/cache-curto";

import { portaDasPermissoes, publicaMasComSessao } from "./porta-do-proxy";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ORG_ALHEIA = "cccccccc-0000-4000-8000-000000000003";

type Linhas = Record<string, unknown>;

function banco(porOrg: Record<string, Linhas | null>, opts: { falha?: boolean; orgs?: string[] } = {}) {
  const chamadas: string[] = [];
  const rpc = vi.fn(async (nome: string, args?: { p_org?: string }) => {
    chamadas.push(`${nome}:${args?.p_org ?? ""}`);
    if (opts.falha) return { data: null, error: { message: "fora do ar" } };
    if (nome === "fn_user_org_ids") return { data: opts.orgs ?? Object.keys(porOrg), error: null };
    return { data: porOrg[args?.p_org ?? ""] ?? null, error: null };
  });
  return { supabase: { rpc } as never, chamadas };
}

function pedido(path: string, init: { method?: string; headers?: Record<string, string>; cookies?: Record<string, string> } = {}) {
  const headers = new Headers(init.headers ?? {});
  const cookies = Object.entries(init.cookies ?? {}).map(([k, v]) => `${k}=${v}`).join("; ");
  if (cookies) headers.set("cookie", cookies);
  return new NextRequest(new URL(path, "https://crm.exemplo.test"), { method: init.method ?? "GET", headers });
}

const agenteSemFunis = { cargo: "agent", cargo_padrao: {}, pessoa: { "/app/kanban": "nenhum" } };
const agenteComum = { cargo: "agent", cargo_padrao: {}, pessoa: {} };

beforeEach(() => {
  auditado.mockClear();
  esquecerTudo();
});

describe("portaDasPermissoes", () => {
  it("banco_fora_do_ar_api_503_e_pagina_vai_para_sem_acesso", async () => {
    const { supabase } = banco({}, { falha: true });
    const api = await portaDasPermissoes(pedido("/api/v1/imports", { method: "POST", cookies: { active_org: ORG_A } }), supabase, "u", "r");
    expect(api?.status).toBe(503);
    expect(await api?.json()).toEqual({
      error: { code: "permissoes_indisponiveis", message: "Não foi possível conferir suas permissões agora. Tente de novo em instantes." },
    });
    const pagina = await portaDasPermissoes(pedido("/app/kanban", { cookies: { active_org: ORG_A } }), supabase, "u", "r");
    expect(pagina?.status).toBe(307);
    expect(pagina?.headers.get("location")).toContain("/app/sem-acesso?motivo=permissoes_indisponiveis");
  });

  it("rota_sem_dono_nem_consulta_o_banco", async () => {
    const { supabase, chamadas } = banco({}, { falha: true });
    expect(await portaDasPermissoes(pedido("/api/v1/me", { method: "POST" }), supabase, "u", "r")).toBeNull();
    expect(await portaDasPermissoes(pedido("/api/v1/tags"), supabase, "u", "r")).toBeNull();
    expect(chamadas).toEqual([]);
  });

  it("aba_e_cookie_diferentes_vale_a_mais_restrita", async () => {
    // A página lê o cookie; a rota, a aba. As duas têm de passar.
    const { supabase } = banco({ [ORG_A]: agenteComum, [ORG_B]: agenteSemFunis });
    const aba = await portaDasPermissoes(
      pedido("/app/kanban", { headers: { "X-Org-Da-Aba": ORG_B }, cookies: { active_org: ORG_A } }),
      supabase,
      "u",
      "r",
    );
    expect(aba?.headers.get("location")).toContain("motivo=sem_permissao");
    const cookie = await portaDasPermissoes(
      pedido("/app/kanban", { headers: { "X-Org-Da-Aba": ORG_A }, cookies: { active_org: ORG_B } }),
      supabase,
      "u2",
      "r",
    );
    expect(cookie?.headers.get("location")).toContain("motivo=sem_permissao");
  });

  it("cookie_de_empresa_alheia_nao_abre_a_grade", async () => {
    const { supabase } = banco({ [ORG_B]: agenteSemFunis });
    const r = await portaDasPermissoes(pedido("/app/kanban", { cookies: { active_org: ORG_ALHEIA } }), supabase, "u", "r");
    expect(r?.headers.get("location")).toContain("motivo=sem_permissao");
  });

  it("cabecalho_de_empresa_alheia_nao_abre_a_grade", async () => {
    const { supabase } = banco({ [ORG_B]: agenteSemFunis });
    const r = await portaDasPermissoes(
      pedido("/api/v1/pipelines", { method: "POST", headers: { "X-Org-Da-Aba": ORG_ALHEIA }, cookies: { active_org: ORG_B } }),
      supabase,
      "u",
      "r",
    );
    expect(r?.status).toBe(403);
  });

  it("le_as_permissoes_uma_vez_por_janela", async () => {
    const { supabase, chamadas } = banco({ [ORG_A]: agenteComum });
    await portaDasPermissoes(pedido("/app/kanban", { cookies: { active_org: ORG_A } }), supabase, "u", "r");
    await portaDasPermissoes(pedido("/app/kanban", { cookies: { active_org: ORG_A } }), supabase, "u", "r");
    expect(chamadas.filter((c) => c.startsWith("fn_minhas_permissoes"))).toHaveLength(1);
  });

  it("permissao_de_uma_empresa_nao_vale_na_outra", async () => {
    const { supabase } = banco({ [ORG_A]: agenteComum, [ORG_B]: agenteSemFunis });
    expect(await portaDasPermissoes(pedido("/app/kanban", { cookies: { active_org: ORG_A } }), supabase, "u", "r")).toBeNull();
    expect(await portaDasPermissoes(pedido("/app/kanban", { cookies: { active_org: ORG_B } }), supabase, "u", "r")).not.toBeNull();
  });

  it("sem_cookie_vale_a_mais_restrita_das_empresas", async () => {
    const { supabase } = banco({ [ORG_A]: agenteComum, [ORG_B]: agenteSemFunis }, { orgs: [ORG_A, ORG_B] });
    const r = await portaDasPermissoes(pedido("/app/kanban"), supabase, "u", "r");
    expect(r?.headers.get("location")).toContain("motivo=sem_permissao");
  });

  it("recusa_403_grava_authz_denied", async () => {
    const { supabase } = banco({ [ORG_A]: { cargo: "manager", cargo_padrao: { "/app/imports": "ver" }, pessoa: {} } });
    const r = await portaDasPermissoes(pedido("/api/v1/imports", { method: "POST", cookies: { active_org: ORG_A } }), supabase, "u1", "req");
    expect(r?.status).toBe(403);
    expect(await r?.json()).toEqual({ error: { code: "somente_leitura", message: "Você só pode ver este recurso." } });
    expect(auditado).toHaveBeenCalledWith(
      expect.objectContaining({ action: "authz.denied", actorUserId: "u1", organizationId: ORG_A, resourceType: "/app/imports" }),
    );
  });
});

describe("publicaMasComSessao", () => {
  it("escrita_com_sessao_e_sem_token_passa_pela_porta", () => {
    expect(publicaMasComSessao(pedido("/api/v1/messages", { method: "POST", cookies: { "sb-teste-auth": "x" } }), "sb-teste-auth")).toBe(true);
  });
  it("leitura_com_sessao_em_rota_com_dono_passa_pela_porta", () => {
    // "Tirar Desempenho do Gerente bloqueia tela e API": a leitura da API também.
    expect(publicaMasComSessao(pedido("/api/v1/metrics/funil", { cookies: { "sb-teste-auth": "x" } }), "sb-teste-auth")).toBe(true);
  });

  it("leitura_de_dado_de_cliente_passa_pela_porta", () => {
    for (const rota of ["/api/v1/contacts", "/api/v1/conversations", "/api/v1/ai/replies"]) {
      expect(publicaMasComSessao(pedido(rota, { cookies: { "sb-teste-auth": "x" } }), "sb-teste-auth"), rota).toBe(true);
    }
  });

  it("leitura_de_rota_compartilhada_ou_com_token_fica_como_esta", () => {
    expect(publicaMasComSessao(pedido("/api/v1/tags", { cookies: { "sb-teste-auth": "x" } }), "sb-teste-auth")).toBe(false);
    expect(
      publicaMasComSessao(
        pedido("/api/v1/metrics/funil", { headers: { authorization: "Bearer dsk_x" }, cookies: { "sb-teste-auth": "x" } }),
        "sb-teste-auth",
      ),
    ).toBe(false);
    expect(publicaMasComSessao(pedido("/api/v1/metrics/funil"), "sb-teste-auth")).toBe(false);
  });

  it("com_token_ou_sem_sessao_fica_como_esta", () => {
    expect(
      publicaMasComSessao(
        pedido("/api/v1/messages", { method: "POST", headers: { authorization: "Bearer dsk_x" }, cookies: { "sb-teste-auth": "x" } }),
        "sb-teste-auth",
      ),
    ).toBe(false);
    expect(publicaMasComSessao(pedido("/api/v1/messages", { method: "POST" }), "sb-teste-auth")).toBe(false);
    expect(publicaMasComSessao(pedido("/api/v1/tags", { cookies: { "sb-teste-auth.0": "x" } }), "sb-teste-auth")).toBe(false);
    expect(publicaMasComSessao(pedido("/api/v1/health", { method: "POST", cookies: { "sb-teste-auth": "x" } }), "sb-teste-auth")).toBe(false);
  });
});
