import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { deveMostrarAtendente } from "@/lib/inbox/mostrar-atendente";
import { RECURSOS_OPCIONAIS } from "@/lib/recursos-opcionais/catalogo";
import {
  atendimentoConfigPatchSchema,
  conversaFicaComQuemAtendeu,
  mesclarSettingsDeAtendimento,
  primeiraRespostaAssume,
  routingConfigSchema,
} from "@/lib/schemas/routing";

/**
 * "Quem responde primeiro assume" (decisão do dono, 16/12/2026): todos veem e
 * respondem qualquer atendimento, e o responsável é quem respondeu primeiro
 * o atendimento sem dono. Difere de "a conversa fica com quem atendeu" porque
 * NÃO devolve o atendimento reaberto ao último atendente.
 */

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/api/auth-dual", () => ({ resolveAuthDual: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/lib/inbox/atividade-de-comando", () => ({
  registrarTrocaDeComando: vi.fn(async () => undefined),
}));

describe("primeiraRespostaAssume", () => {
  it.each([
    ["settings ausente", null],
    ["routing sem a chave", { routing: { mode: "manual" } }],
    ["false", { routing: { primeira_resposta_assume: false } }],
    ["texto \"true\"", { routing: { primeira_resposta_assume: "true" } }],
  ])("desligado com %s", (_nome, settings) => {
    expect(primeiraRespostaAssume(settings)).toBe(false);
  });

  it("liga só com o booleano true e o padrão do schema é desligado", () => {
    expect(primeiraRespostaAssume({ routing: { primeira_resposta_assume: true } })).toBe(true);
    expect(routingConfigSchema.parse({}).primeira_resposta_assume).toBe(false);
  });

  it("salvar outra coisa não desliga o ajuste, e ligar não liga o 'fica com quem atendeu'", () => {
    const ligado = mesclarSettingsDeAtendimento(
      {},
      atendimentoConfigPatchSchema.parse({ mode: "manual", primeira_resposta_assume: true }),
    ).settings;
    expect(primeiraRespostaAssume(ligado)).toBe(true);
    expect(conversaFicaComQuemAtendeu(ligado)).toBe(false);

    const depois = mesclarSettingsDeAtendimento(
      ligado,
      atendimentoConfigPatchSchema.parse({ mode: "round_robin" }),
    ).settings;
    expect(primeiraRespostaAssume(depois)).toBe(true);

    const desligado = mesclarSettingsDeAtendimento(
      ligado,
      atendimentoConfigPatchSchema.parse({ mode: "manual", primeira_resposta_assume: false }),
    ).settings;
    expect(primeiraRespostaAssume(desligado)).toBe(false);
  });

  it("aparece no catálogo de recursos opcionais", () => {
    const recurso = RECURSOS_OPCIONAIS.find((r) => r.id === "primeira_resposta_assume");
    expect(recurso?.href).toBe("/app/settings/atendimento");
  });
});

const organizationId = "22222222-2222-4222-8222-222222222222";
const conversationId = "44444444-4444-4444-8444-444444444444";
const userId = "11111111-1111-4111-8111-111111111111";
const rpc = vi.fn();
let settings: unknown = null;
const from = vi.fn(() => {
  const cadeia = {
    select: () => cadeia,
    eq: () => cadeia,
    maybeSingle: async () => ({ data: { settings }, error: null }),
  };
  return cadeia;
});

function req() {
  return new NextRequest("http://localhost/api/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ conversation_id: conversationId, type: "text", body: "Resposta" }),
  });
}

describe("POST /messages com só 'quem responde primeiro assume' ligado", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveAuthDual).mockResolvedValue({
      ok: true,
      via: "session",
      organizationId,
      actor: { type: "user", id: userId },
      supabase: { rpc, from } as never,
      idioma: "pt-BR",
    });
    vi.mocked(sendMessageHandler).mockResolvedValue({
      id: "message-1",
      conversation_id: conversationId,
      status: "sent",
    } as never);
    rpc.mockResolvedValue({ data: [{ id: conversationId }], error: null });
  });

  it("assume o atendimento livre pelo claim condicional", async () => {
    settings = { routing: { mode: "manual", primeira_resposta_assume: true } };
    const { POST } = await import("@/app/api/v1/messages/route");
    const response = await POST(req());
    expect(response.status).toBe(201);
    expect(rpc).toHaveBeenCalledWith("fn_conversation_assign", {
      p_organization_id: organizationId,
      p_conversation_id: conversationId,
      p_to_user_id: userId,
      p_reason: "claim",
      p_enforce_expected: true,
    });
  });

  it("com os dois ajustes desligados, responder não assume", async () => {
    settings = { routing: { mode: "manual" } };
    const { POST } = await import("@/app/api/v1/messages/route");
    await POST(req());
    expect(rpc).not.toHaveBeenCalledWith("fn_conversation_assign", expect.anything());
  });
});

describe("deveMostrarAtendente: o nome do responsável aparece em toda linha com dono", () => {
  const umDono = [{ assigned_to_user_id: "u1" }, { assigned_to_user_id: null }];

  it("mostra mesmo quando a página inteira tem um dono só", () => {
    expect(deveMostrarAtendente({}, umDono)).toBe(true);
  });

  it("não mostra na aba 'Minhas' (todas as linhas são da própria pessoa)", () => {
    expect(deveMostrarAtendente({ assigned_to: "me" }, umDono)).toBe(false);
  });

  it("não mostra na aba que só lista automático", () => {
    expect(deveMostrarAtendente({ comando: ["automatico"] }, umDono)).toBe(false);
  });

  it("não mostra quando nenhuma linha tem dono", () => {
    expect(deveMostrarAtendente({}, [{ assigned_to_user_id: null }])).toBe(false);
  });
});
