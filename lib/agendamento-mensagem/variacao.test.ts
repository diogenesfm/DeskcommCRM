import { describe, expect, it } from "vitest";
import { comVariacao, VARIACAO_MAX_MIN } from "./variacao";

const BASE = "2026-12-08T12:00:00.000Z";

describe("comVariacao", () => {
  it("sem variação devolve o mesmo instante", () => {
    expect(comVariacao(BASE, 0)).toBe(BASE);
    expect(comVariacao(BASE, null)).toBe(BASE);
  });

  it("só atrasa, de 0 até a variação inteira", () => {
    expect(comVariacao(BASE, 10, () => 0)).toBe(BASE);
    expect(comVariacao(BASE, 10, () => 0.999)).toBe("2026-12-08T12:10:00.000Z");
    expect(comVariacao(BASE, 10, () => 0.5)).toBe("2026-12-08T12:05:00.000Z");
  });

  it("respeita o teto", () => {
    expect(comVariacao(BASE, 500, () => 0.999)).toBe(new Date(Date.parse(BASE) + VARIACAO_MAX_MIN * 60_000).toISOString());
  });
});
