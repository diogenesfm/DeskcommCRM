import { describe, expect, it, vi } from "vitest";

const primeira = vi.hoisted(() => ({ valor: true }));
vi.mock("@/lib/leads/origem-do-site", () => ({
  ehAPrimeiraMensagemDoContato: vi.fn(async () => primeira.valor),
}));

import type { SupabaseClient } from "@supabase/supabase-js";

import { capturarCodigoDeIndicacao } from "@/lib/integracoes/parceiros/captura";

const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL = "22222222-2222-4222-8222-222222222222";
const config = { organizationId: ORG, channelSessionId: CANAL };

function admin(customFields: Record<string, unknown> | null) {
  const update = vi.fn((_v: unknown) => ({ eq: () => ({ eq: async () => ({ error: null }) }) }));
  const cliente = {
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { custom_fields: customFields }, error: null }) }) }) }),
      update,
    }),
  } as unknown as SupabaseClient;
  return { cliente, update };
}

const mensagem = (extra: Record<string, unknown> = {}) => ({
  organizationId: ORG,
  contactId: "ct-1",
  channelSessionId: CANAL,
  messageId: "m-1",
  texto: "Olá, vim pela indicação ubr-001",
  ...extra,
});

describe("código de indicação na primeira mensagem", () => {
  it("grava o código e o tipo no contato, mantendo os outros campos", async () => {
    primeira.valor = true;
    const { cliente, update } = admin({ cidade: "Goiânia" });
    expect(await capturarCodigoDeIndicacao(cliente, mensagem(), config)).toBe(true);
    expect(update).toHaveBeenCalledWith({
      custom_fields: { cidade: "Goiânia", parceiros_codigo: "UBR-001", parceiros_codigo_tipo: "parceiro" },
    });
  });

  it("primeiro toque vence: não troca um código já gravado", async () => {
    const { cliente, update } = admin({ parceiros_codigo: "ABC-123" });
    expect(await capturarCodigoDeIndicacao(cliente, mensagem(), config)).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it("só na primeira mensagem do contato", async () => {
    primeira.valor = false;
    const { cliente, update } = admin({});
    expect(await capturarCodigoDeIndicacao(cliente, mensagem(), config)).toBe(false);
    expect(update).not.toHaveBeenCalled();
    primeira.valor = true;
  });

  it("só no número e na organização do programa", async () => {
    const { cliente, update } = admin({});
    expect(await capturarCodigoDeIndicacao(cliente, mensagem({ channelSessionId: "outro" }), config)).toBe(false);
    expect(await capturarCodigoDeIndicacao(cliente, mensagem({ organizationId: "outra" }), config)).toBe(false);
    expect(await capturarCodigoDeIndicacao(cliente, mensagem(), null)).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it("nunca lança, mesmo com o banco fora", async () => {
    const cliente = {
      from: () => {
        throw new Error("banco fora");
      },
    } as unknown as SupabaseClient;
    expect(await capturarCodigoDeIndicacao(cliente, mensagem(), config)).toBe(false);
  });
});
