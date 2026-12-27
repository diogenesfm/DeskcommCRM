import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { esquecerTudo } from "@/lib/auth/cache-curto";

import { definirOrgDaAba, headersComCarimbo, semCarimboDaAba } from "./org-da-aba";
import { portaDaAba } from "./porta-da-aba";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";

function banco(orgs: string[], opts: { suporte?: string; falha?: boolean } = {}) {
  const rpc = vi.fn(async (nome: string) => {
    if (opts.falha) return { data: null, error: { message: "fora do ar" } };
    if (nome === "fn_support_context") return { data: opts.suporte ? { organization_id: opts.suporte } : null, error: null };
    return { data: orgs, error: null };
  });
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { display_name: "Empresa B" } }) };
  return { rpc, from: () => q } as never;
}
const pedido = (aba?: string, cookie?: string) =>
  new NextRequest("https://crm.exemplo.test/api/v1/contacts/import", {
    method: "POST",
    headers: { ...(aba ? { "X-Org-Da-Aba": aba } : {}), ...(cookie ? { cookie: `active_org=${cookie}` } : {}) },
  });

beforeEach(() => {
  esquecerTudo();
  definirOrgDaAba(null);
});

describe("portaDaAba", () => {
  it("recusa a aba que ficou em outra empresa, com o nome da empresa da sessão", async () => {
    const r = await portaDaAba(pedido(A, B), banco([A, B]), "u", "r", false);
    expect(r?.status).toBe(409);
    expect(await r?.json()).toMatchObject({
      error: { code: "org_divergente", details: { organization_id: B, organization_name: "Empresa B" } },
    });
  });

  it("outro login no mesmo navegador: o cookie que sobrou não esconde a divergência", async () => {
    expect((await portaDaAba(pedido(A, A), banco([B]), "u2", "r", false))?.status).toBe(409);
  });

  it("deixa passar o que confere, o que não declara a aba e o que só a rota sabe", async () => {
    expect(await portaDaAba(pedido(A, A), banco([A, B]), "u", "r", false)).toBeNull();
    expect(await portaDaAba(pedido(undefined, B), banco([A, B]), "u", "r", false)).toBeNull();
    expect(await portaDaAba(pedido(A), banco([A, B]), "u3", "r", false)).toBeNull();
    expect(await portaDaAba(pedido(A, B), banco([A, B], { falha: true }), "u4", "r", false)).toBeNull();
  });

  it("no acompanhamento vale a empresa acompanhada", async () => {
    expect(await portaDaAba(pedido(A, B), banco([B], { suporte: A }), "u5", "r", true)).toBeNull();
    expect((await portaDaAba(pedido(B, B), banco([B], { suporte: A }), "u5", "r", true))?.status).toBe(409);
  });
});

describe("headersComCarimbo", () => {
  const origem = "https://crm.exemplo.test";
  it("carimba gravação e server action do próprio CRM, e mais nada", async () => {
    expect(headersComCarimbo("/api/v1/x", { method: "POST" }, origem)).toBeNull();
    definirOrgDaAba({ orgId: A, nome: "Empresa A", idioma: "pt-BR" });
    expect(headersComCarimbo("/api/v1/x", { method: "POST" }, origem)?.get("X-Org-Da-Aba")).toBe(A);
    expect(headersComCarimbo("/app/contacts", { method: "POST", headers: { "next-action": "1" } }, origem)?.get("X-Org-Da-Aba")).toBe(A);
    expect(headersComCarimbo("/api/v1/x", { method: "POST", headers: { "X-Org-Da-Aba": B } }, origem)?.get("X-Org-Da-Aba")).toBe(B);
    expect(headersComCarimbo("/api/v1/x", undefined, origem)).toBeNull();
    // Extensões: a rota confere a empresa com o código próprio dela.
    expect(headersComCarimbo("/api/v1/extensions/1/configuration", { method: "PUT", headers: { "X-Expected-Organization-Id": A } }, origem)).toBeNull();
    expect(headersComCarimbo("/login", { method: "POST" }, origem)).toBeNull();
    expect(headersComCarimbo("https://outro.test/api/v1/x", { method: "POST" }, origem)).toBeNull();
    await semCarimboDaAba(async () => expect(headersComCarimbo("/api/v1/x", { method: "POST" }, origem)).toBeNull());
    expect(headersComCarimbo("/api/v1/x", { method: "POST" }, origem)).not.toBeNull();
  });
});
