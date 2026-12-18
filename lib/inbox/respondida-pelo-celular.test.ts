import { describe, expect, it } from "vitest";

import {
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

describe("soQuemAguardaResposta", () => {
  it("pede ao banco só as conversas NÃO respondidas pelo celular", () => {
    const chamadas: Array<[string, unknown]> = [];
    const consulta = {
      eq(coluna: string, valor: boolean) {
        chamadas.push([coluna, valor]);
        return consulta;
      },
    };
    expect(soQuemAguardaResposta(consulta)).toBe(consulta);
    expect(chamadas).toEqual([[COLUNA_RESPONDIDA_PELO_CELULAR, false]]);
    expect(COLUNA_RESPONDIDA_PELO_CELULAR).toBe("respondida_pelo_celular");
  });
});
