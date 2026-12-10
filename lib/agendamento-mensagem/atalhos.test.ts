// @vitest-environment node
import { describe, expect, it } from "vitest";

import { dataDoAtalho, momentoDoAtalho, momentoPadraoDoFormulario } from "./atalhos";

// Datas montadas com o construtor local: o teste vale em qualquer fuso da máquina.
const em = (a: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(a, m - 1, d, h, min, s);

describe("atalhos de data do agendamento", () => {
  // 08/12/2026 é uma terça-feira.
  const agora = em(2026, 12, 8, 14, 30);

  it("hoje, amanhã, próxima segunda e próxima semana", () => {
    expect(dataDoAtalho("hoje", agora)).toBe("2026-12-08");
    expect(dataDoAtalho("amanha", agora)).toBe("2026-12-09");
    expect(dataDoAtalho("proxima_segunda", agora)).toBe("2026-12-14");
    expect(dataDoAtalho("proxima_semana", agora)).toBe("2026-12-15");
  });

  it("numa segunda, a próxima segunda é a da semana seguinte", () => {
    expect(dataDoAtalho("proxima_segunda", em(2026, 12, 14, 9))).toBe("2026-12-21");
  });

  it("vira o mês e o ano", () => {
    expect(dataDoAtalho("amanha", em(2026, 12, 31, 10))).toBe("2027-01-01");
    expect(dataDoAtalho("proxima_semana", em(2027, 2, 25, 10))).toBe("2027-03-04");
  });
});

describe("atalhos de hora do agendamento", () => {
  it("daqui 15 min, 30 min e 1 hora, em minuto cheio", () => {
    const agora = em(2026, 12, 8, 14, 30);
    expect(momentoDoAtalho("em_15_minutos", agora)).toEqual({ data: "2026-12-08", hora: "14:45" });
    expect(momentoDoAtalho("em_30_minutos", agora)).toEqual({ data: "2026-12-08", hora: "15:00" });
    expect(momentoDoAtalho("em_1_hora", agora)).toEqual({ data: "2026-12-08", hora: "15:30" });
  });

  it("arredonda para cima: nunca fica menos tempo à frente do que o atalho diz", () => {
    expect(momentoDoAtalho("em_5_minutos", em(2026, 12, 8, 10, 0, 50))).toEqual({ data: "2026-12-08", hora: "10:06" });
  });

  it("daqui 1 hora perto da meia-noite cai no dia seguinte", () => {
    expect(momentoDoAtalho("em_1_hora", em(2026, 12, 8, 23, 30))).toEqual({ data: "2026-12-09", hora: "00:30" });
  });

  it("amanhã às 9h", () => {
    expect(momentoDoAtalho("amanha_as_9", em(2026, 12, 8, 23, 59))).toEqual({ data: "2026-12-09", hora: "09:00" });
  });

  it("próximo dia útil às 9h pula o fim de semana", () => {
    // Sexta 11/12/2026 → segunda 14/12.
    expect(momentoDoAtalho("proximo_dia_util_as_9", em(2026, 12, 11, 16))).toEqual({ data: "2026-12-14", hora: "09:00" });
    // Sábado → segunda; terça → quarta.
    expect(momentoDoAtalho("proximo_dia_util_as_9", em(2026, 12, 12, 10))).toEqual({ data: "2026-12-14", hora: "09:00" });
    expect(momentoDoAtalho("proximo_dia_util_as_9", em(2026, 12, 8, 10))).toEqual({ data: "2026-12-09", hora: "09:00" });
  });
});

describe("o que um agendamento novo já traz", () => {
  it("hoje, daqui 5 minutos", () => {
    expect(momentoPadraoDoFormulario(em(2026, 12, 8, 14, 30))).toEqual({ data: "2026-12-08", hora: "14:35" });
  });
});
