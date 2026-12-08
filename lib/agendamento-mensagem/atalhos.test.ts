// @vitest-environment node
import { describe, expect, it } from "vitest";

import { dataDoAtalho, momentoDoAtalho } from "./atalhos";

// Datas montadas com o construtor local: o teste vale em qualquer fuso da máquina.
const em = (a: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(a, m - 1, d, h, min, s);

describe("atalhos de data do agendamento", () => {
  const agora = em(2026, 12, 8, 14, 30);

  it("hoje, amanhã e semana que vem", () => {
    expect(dataDoAtalho("hoje", agora)).toBe("2026-12-08");
    expect(dataDoAtalho("amanha", agora)).toBe("2026-12-09");
    expect(dataDoAtalho("semana_que_vem", agora)).toBe("2026-12-15");
  });

  it("vira o mês e o ano", () => {
    expect(dataDoAtalho("amanha", em(2026, 12, 31, 10))).toBe("2027-01-01");
    expect(dataDoAtalho("semana_que_vem", em(2027, 2, 25, 10))).toBe("2027-03-04");
  });
});

describe("atalhos de hora do agendamento", () => {
  it("daqui 5 minutos e daqui 1 hora, em minuto cheio", () => {
    expect(momentoDoAtalho("em_5_minutos", em(2026, 12, 8, 14, 30))).toEqual({ data: "2026-12-08", hora: "14:35" });
    expect(momentoDoAtalho("em_1_hora", em(2026, 12, 8, 14, 30))).toEqual({ data: "2026-12-08", hora: "15:30" });
  });

  it("arredonda para cima: nunca fica menos de 5 minutos à frente", () => {
    expect(momentoDoAtalho("em_5_minutos", em(2026, 12, 8, 10, 0, 50))).toEqual({ data: "2026-12-08", hora: "10:06" });
  });

  it("daqui 1 hora perto da meia-noite cai no dia seguinte", () => {
    expect(momentoDoAtalho("em_1_hora", em(2026, 12, 8, 23, 30))).toEqual({ data: "2026-12-09", hora: "00:30" });
  });

  it("amanhã às 9h", () => {
    expect(momentoDoAtalho("amanha_as_9", em(2026, 12, 8, 23, 59))).toEqual({ data: "2026-12-09", hora: "09:00" });
  });
});
