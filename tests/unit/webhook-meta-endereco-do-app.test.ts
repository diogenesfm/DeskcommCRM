import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** O endereço fixo do app da Meta: acha o canal pela conta, só depois da assinatura. */

const SEGREDO = "segredo-de-teste";
const sessoes = vi.fn(async (_: readonly string[]) => [] as unknown[]);
const processar = vi.fn(async (..._a: unknown[]) => ({ desfechos: ["ok"], guardado: true }));
vi.mock("@/lib/channels/meta/app", () => ({ appDaMeta: async () => ({ appSecret: SEGREDO, verifyToken: "verifica" }) }));
vi.mock("@/lib/channels/meta/session", () => ({ metaSessoesPorWaba: (w: readonly string[]) => sessoes(w) }));
vi.mock("@/lib/channels/meta/processar-entrega", () => ({ processarEntregaMeta: (...a: unknown[]) => processar(...a) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { GET, POST } from "@/app/api/v1/webhooks/meta/app/route";

const URL_DO_APP = "http://localhost/api/v1/webhooks/meta/app";
const conta = (id: string) => ({ id, changes: [{ field: "account_update", value: { event: "ACCOUNT_OFFBOARDED" } }] });
const entregar = (corpo: unknown, segredo = SEGREDO) => {
  const body = JSON.stringify(corpo);
  const assinatura = `sha256=${createHmac("sha256", segredo).update(body).digest("hex")}`;
  return POST(new NextRequest(URL_DO_APP, { method: "POST", body, headers: { "x-hub-signature-256": assinatura } }));
};
const pacote = (...ids: string[]) => ({ object: "whatsapp_business_account", entry: ids.map(conta) });

beforeEach(() => {
  sessoes.mockReset().mockResolvedValue([]);
  processar.mockReset().mockResolvedValue({ desfechos: ["ok"], guardado: true });
});

describe("/api/v1/webhooks/meta/app", () => {
  it("GET devolve o desafio em texto puro só com o token certo", async () => {
    const get = (t: string) =>
      GET(new NextRequest(`${URL_DO_APP}?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=123`));
    const r = await get("verifica");
    expect([r.status, await r.text()]).toEqual([200, "123"]);
    expect((await get("errado")).status).toBe(403);
  });

  it("assinatura errada: 401 e nem procura o canal", async () => {
    expect((await entregar(pacote("w1"), "outro")).status).toBe(401);
    expect(sessoes).not.toHaveBeenCalled();
  });

  it("cada canal recebe só os eventos da própria conta", async () => {
    sessoes.mockResolvedValue([{ id: "a", wabaId: "w1" }, { id: "b", wabaId: "w2" }]);
    expect((await entregar(pacote("w1", "w2"))).status).toBe(200);
    const contas = processar.mock.calls.map((c) => (c[2] as Array<{ wabaId: string }>).map((e) => e.wabaId));
    expect(contas).toEqual([["w1"], ["w2"]]);
  });

  it("conta desconhecida: 200 sem processar", async () => {
    expect((await entregar(pacote("w9"))).status).toBe(200);
    expect(processar).not.toHaveBeenCalled();
  });

  it("histórico não guardado ou banco fora: 503, para a Meta reenviar", async () => {
    sessoes.mockResolvedValue([{ id: "a", wabaId: "w1" }]);
    processar.mockResolvedValue({ desfechos: [], guardado: false });
    expect((await entregar(pacote("w1"))).status).toBe(503);
    sessoes.mockRejectedValue(new Error("banco"));
    expect((await entregar(pacote("w1"))).status).toBe(503);
  });
});
