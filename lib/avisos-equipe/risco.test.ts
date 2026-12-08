import { describe, expect, it } from "vitest";
import { avaliarRisco, type EntradaDoRisco } from "./risco";

const seguro: EntradaDoRisco = {
  destinatarios: 4,
  texto: "Bom dia, {nome}! Reunião às 9h.",
  temMidia: false,
  recorrencia: "semanal",
  intervaloDias: null,
  hora: "09:00",
  variacaoMin: 10,
  jaNoDia: 2,
};
const motivos = (e: Partial<EntradaDoRisco>) => avaliarRisco({ ...seguro, ...e }).alertas.map((a) => a.motivo);

describe("avaliarRisco", () => {
  it("poucas pessoas, {nome}, horário comercial, semanal com variação: risco baixo", () => {
    expect(avaliarRisco(seguro)).toEqual({ nivel: "baixo", alertas: [] });
  });

  it("muita gente: atenção acima de 10 e risco alto acima de 20", () => {
    expect(avaliarRisco({ ...seguro, destinatarios: 12 }).nivel).toBe("medio");
    expect(avaliarRisco({ ...seguro, destinatarios: 21 }).nivel).toBe("alto");
  });

  it("texto igual para várias pessoas, link e fora de hora", () => {
    expect(motivos({ texto: "Reunião às 9h." })).toContain("texto_igual");
    expect(motivos({ texto: "Reunião às 9h.", destinatarios: 1 })).not.toContain("texto_igual");
    expect(motivos({ texto: "{nome}, veja https://exemplo.com" })).toContain("link");
    expect(motivos({ hora: "22:30" })).toContain("fora_de_hora");
    expect(motivos({ hora: "07:59" })).toContain("fora_de_hora");
    expect(motivos({ hora: "20:59" })).not.toContain("fora_de_hora");
  });

  it("repetição sem variação e diária para muitos", () => {
    expect(motivos({ variacaoMin: 0 })).toContain("mesmo_minuto");
    expect(motivos({ variacaoMin: 0, recorrencia: "nenhuma" })).not.toContain("mesmo_minuto");
    expect(motivos({ recorrencia: "diaria", destinatarios: 6 })).toContain("diario_para_muitos");
    expect(motivos({ recorrencia: "a_cada_n_dias", intervaloDias: 1, destinatarios: 6 })).toContain("diario_para_muitos");
    expect(motivos({ recorrencia: "a_cada_n_dias", intervaloDias: 7, destinatarios: 6 })).not.toContain("diario_para_muitos");
  });

  it("volume do dia soma o que já está agendado", () => {
    expect(motivos({ jaNoDia: 28 })).toContain("dia_cheio");
    expect(avaliarRisco({ ...seguro, jaNoDia: 58 }).nivel).toBe("alto");
  });
});
