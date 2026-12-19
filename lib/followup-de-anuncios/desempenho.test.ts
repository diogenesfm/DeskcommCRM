import { describe, expect, it } from "vitest";
import { notaQueVale, notasPorAtendente, segundaDaSemana, type LinhaDeNota } from "./desempenho";

const ANA = "aaaaaaaa-0000-4000-8000-000000000001";
const BRUNO = "aaaaaaaa-0000-4000-8000-000000000002";

function linha(p: Partial<LinhaDeNota>): LinhaDeNota {
  return { atendente_user_id: ANA, autor: "pessoa", nota: 7, nota_final: 70, nota_revisada: null, ...p };
}

describe("nota da auditoria por atendente (tela Desempenho)", () => {
  it("vale a nota revisada; sem ela a final; auditoria antiga (só 0 a 10) vira ×10", () => {
    expect(notaQueVale(linha({ nota_final: 48, nota_revisada: 65 }))).toBe(65);
    expect(notaQueVale(linha({ nota_final: 48 }))).toBe(48);
    expect(notaQueVale(linha({ nota: 6, nota_final: null }))).toBe(60);
  });

  it("agrupa por pessoa, conta as faixas e ordena pela média, com o agente de IA por último", () => {
    const r = notasPorAtendente([
      linha({ nota_final: 90 }),
      linha({ nota_final: 70 }),
      linha({ atendente_user_id: BRUNO, nota_final: 40 }),
      linha({ atendente_user_id: ANA, autor: "agente", nota_final: 95 }),
    ]);
    expect(r).toEqual([
      { user_id: ANA, agente: false, auditados: 2, media: 80, bom: 1, regular: 1, ruim: 0 },
      { user_id: BRUNO, agente: false, auditados: 1, media: 40, bom: 0, regular: 0, ruim: 1 },
      { user_id: null, agente: true, auditados: 1, media: 95, bom: 1, regular: 0, ruim: 0 },
    ]);
  });

  it("o agente de IA nunca soma na nota de uma pessoa, e conversa sem atendente fica à parte", () => {
    const r = notasPorAtendente([
      linha({ autor: "agente", atendente_user_id: ANA, nota_final: 20 }),
      linha({ atendente_user_id: null, nota_final: 85 }),
    ]);
    expect(r.find((l) => l.user_id === ANA)).toBeUndefined();
    expect(r.find((l) => l.user_id === null && !l.agente)?.auditados).toBe(1);
  });

  it("sem linhas, lista vazia", () => {
    expect(notasPorAtendente([])).toEqual([]);
  });

  it("segunda-feira da semana, a chave da auditoria", () => {
    expect(segundaDaSemana("2026-12-17")).toBe("2026-12-14"); // quinta
    expect(segundaDaSemana("2026-12-14")).toBe("2026-12-14"); // segunda
    expect(segundaDaSemana("2026-12-20")).toBe("2026-12-14"); // domingo
  });
});
