import { describe, expect, it } from "vitest";

import {
  aguardaResposta,
  COLUNA_RESPONDIDA_PELO_CELULAR,
  respondidaPeloCelular,
  soQuemAguardaResposta,
} from "@/lib/inbox/respondida-pelo-celular";

/**
 * "A última fala é nossa, pelo celular" — a régua que tira a conversa da Fila.
 *
 * O espelho SQL é `public.respondida_pelo_celular(conversations)` (migration
 * 9636); os dois são casados em `tests/invariants/respondida-pelo-celular.test.ts`.
 */
describe("respondidaPeloCelular", () => {
  it("sem resposta pelo celular → não está respondida", () => {
    expect(respondidaPeloCelular({ respondida_pelo_celular_em: null, last_inbound_at: "2026-12-18T10:00:00Z" })).toBe(false);
    expect(respondidaPeloCelular({})).toBe(false);
  });

  it("resposta pelo celular DEPOIS da última mensagem do cliente → respondida", () => {
    expect(
      respondidaPeloCelular({
        respondida_pelo_celular_em: "2026-12-18T10:05:00Z",
        last_inbound_at: "2026-12-18T10:00:00Z",
      }),
    ).toBe(true);
  });

  it("o cliente escreveu de novo depois da resposta → volta a aguardar", () => {
    expect(
      respondidaPeloCelular({
        respondida_pelo_celular_em: "2026-12-18T10:05:00Z",
        last_inbound_at: "2026-12-18T10:06:00Z",
      }),
    ).toBe(false);
  });

  it("mesmo instante conta como respondida (a resposta não é anterior ao cliente)", () => {
    expect(
      respondidaPeloCelular({
        respondida_pelo_celular_em: "2026-12-18T10:05:00Z",
        last_inbound_at: "2026-12-18T10:05:00Z",
      }),
    ).toBe(true);
  });

  it("conversa que nasceu pelo celular, sem mensagem do cliente → respondida", () => {
    expect(respondidaPeloCelular({ respondida_pelo_celular_em: "2026-12-18T10:05:00Z", last_inbound_at: null })).toBe(true);
  });

  it("o literal do Postgres com fuso (+00:00) é lido como data, não como texto", () => {
    expect(
      respondidaPeloCelular({
        respondida_pelo_celular_em: "2026-12-18 10:05:00+00",
        last_inbound_at: "2026-12-18T09:59:59.999Z",
      }),
    ).toBe(true);
  });
});

describe("aguardaResposta", () => {
  const esperando = { awaiting_since: "2026-12-18T10:00:00Z", last_inbound_at: "2026-12-18T10:00:00Z", is_group: false };
  it("o cliente falou e ninguém respondeu → aguarda", () => {
    expect(aguardaResposta(esperando)).toBe(true);
  });
  it("o cliente nunca falou, ou já respondemos pelo celular → não aguarda", () => {
    expect(aguardaResposta({ ...esperando, awaiting_since: null })).toBe(false);
    expect(aguardaResposta({ ...esperando, respondida_pelo_celular_em: "2026-12-18T10:05:00Z" })).toBe(false);
  });
  it("grupo só entra quando a pessoa filtrou grupos", () => {
    expect(aguardaResposta({ ...esperando, is_group: true })).toBe(false);
    expect(aguardaResposta({ ...esperando, is_group: true }, { grupos: true })).toBe(true);
  });
});

describe("soQuemAguardaResposta", () => {
  function pedir(opcoes?: { grupos?: boolean }) {
    const chamadas: unknown[][] = [];
    const consulta = {
      eq: (...a: unknown[]) => (chamadas.push(["eq", ...a]), consulta),
      not: (...a: unknown[]) => (chamadas.push(["not", ...a]), consulta),
    };
    expect(soQuemAguardaResposta(consulta, opcoes)).toBe(consulta);
    return chamadas;
  }
  const base = [["eq", COLUNA_RESPONDIDA_PELO_CELULAR, false], ["not", "awaiting_since", "is", null]];

  it("pede ao banco só quem espera resposta, sem os grupos", () => {
    expect(pedir()).toEqual([...base, ["eq", "is_group", false]]);
    expect(COLUNA_RESPONDIDA_PELO_CELULAR).toBe("respondida_pelo_celular");
  });
  it("com o filtro de grupos, não os tira", () => {
    expect(pedir({ grupos: true })).toEqual(base);
  });
});
