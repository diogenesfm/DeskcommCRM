import { beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "token-ficticio-de-teste-com-mais-de-32-caracteres";

const estado = vi.hoisted(() => ({
  env: {} as Record<string, string>,
  falhas: 0,
  receber: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ env: estado.env }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  peekRateLimit: vi.fn(async () => estado.falhas),
  checkRateLimit: vi.fn(async () => {
    estado.falhas += 1;
    return true;
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/integracoes/parceiros/pedido-supabase", () => ({ depsDoPedidoSupabase: vi.fn(() => ({})) }));
vi.mock("@/lib/integracoes/parceiros/pedido", () => ({ receberPedido: estado.receber }));

import { POST } from "@/app/api/v1/integrations/parceiros/whatsapp/route";

function req(corpo: unknown, auth: string | null = `Bearer ${TOKEN}`) {
  const headers = new Headers({ "content-type": "application/json", "x-forwarded-for": "203.0.113.7" });
  if (auth) headers.set("authorization", auth);
  return new Request("https://crm.exemplo.test/api/v1/integrations/parceiros/whatsapp", {
    method: "POST",
    headers,
    body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
  }) as unknown as Parameters<typeof POST>[0];
}

describe("POST /api/v1/integrations/parceiros/whatsapp", () => {
  beforeEach(() => {
    for (const k of Object.keys(estado.env)) delete estado.env[k];
    Object.assign(estado.env, {
      PARCEIROS_TOKEN: TOKEN,
      PARCEIROS_ORGANIZATION_ID: "11111111-1111-4111-8111-111111111111",
      PARCEIROS_CHANNEL_SESSION_ID: "22222222-2222-4222-8222-222222222222",
    });
    estado.falhas = 0;
    estado.receber.mockReset();
    estado.receber.mockResolvedValue({ http: 200, corpo: { status: "enviado", mensagem_id: "msg-1" } });
  });

  it("sem as variáveis, a integração fica desligada (503)", async () => {
    delete estado.env.PARCEIROS_TOKEN;
    const r = await POST(req({}));
    expect(r.status).toBe(503);
    expect(estado.receber).not.toHaveBeenCalled();
  });

  it("token ausente ou errado responde 401 e não processa", async () => {
    expect((await POST(req({}, null))).status).toBe(401);
    expect((await POST(req({}, "Bearer outro-token-qualquer-com-tamanho-suficiente"))).status).toBe(401);
    expect(estado.receber).not.toHaveBeenCalled();
  });

  it("muitas falhas de autenticação do mesmo IP: 429", async () => {
    estado.falhas = 10;
    const r = await POST(req({}));
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
  });

  it("JSON inválido responde 400", async () => {
    expect((await POST(req("{não é json"))).status).toBe(400);
  });

  it("token certo passa o corpo adiante e devolve a resposta do contrato", async () => {
    const r = await POST(req({ id: "x" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: "enviado", mensagem_id: "msg-1" });
    expect(r.headers.get("x-request-id")).toBeTruthy();
    expect(estado.receber).toHaveBeenCalledWith({}, { id: "x" });
  });

  it("repassa 409 e 422 como vieram", async () => {
    estado.receber.mockResolvedValueOnce({ http: 409, corpo: { erro: "id_repetido" } });
    expect((await POST(req({}))).status).toBe(409);
    estado.receber.mockResolvedValueOnce({ http: 422, corpo: { motivo: "optout" } });
    const r = await POST(req({}));
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({ motivo: "optout" });
  });
});
