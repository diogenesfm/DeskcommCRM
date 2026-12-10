import { describe, expect, it } from "vitest";
import { horaDoEnvio } from "@/lib/i18n/hora-curta";

/** Na Fila o canto diz QUANDO a mensagem chegou, sempre com a hora. */
describe("horaDoEnvio", () => {
  const agora = new Date(2026, 11, 9, 10, 0);
  it("hoje: só a hora", () => {
    expect(horaDoEnvio(new Date(2026, 11, 9, 8, 5).toISOString(), "Ontem", agora)).toBe("08:05");
  });
  it("ontem: a palavra e a hora", () => {
    expect(horaDoEnvio(new Date(2026, 11, 8, 20, 43).toISOString(), "Ontem", agora)).toBe("Ontem 20:43");
  });
  it("antes de ontem: dia/mês e a hora", () => {
    expect(horaDoEnvio(new Date(2026, 11, 2, 7, 1).toISOString(), "Ontem", agora)).toBe("02/12 07:01");
  });
  it("sem data ou data inválida: vazio", () => {
    expect(horaDoEnvio(null, "Ontem", agora)).toBe("");
    expect(horaDoEnvio("x", "Ontem", agora)).toBe("");
  });
});
