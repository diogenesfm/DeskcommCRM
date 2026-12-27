import { describe, expect, it } from "vitest";

import { esperas, resumirAtendimento, type ConversaMedida, type Fala } from "./esperas";
import { lerHorarioComercial, RelogioComercial, type HorarioComercial } from "./horario";

const SEMANA = { abre: "09:00", fecha: "18:00" };
const HORARIO: HorarioComercial = {
  dias: [null, SEMANA, SEMANA, SEMANA, SEMANA, SEMANA, { abre: "09:00", fecha: "12:00" }],
  fecha_em_feriado: true,
  meta_minutos: 15,
};
const relogio = new RelogioComercial(HORARIO, "America/Sao_Paulo");

/** Hora de São Paulo. 02/12/2026 é quarta; 04, sexta; 05, sábado; 07, segunda. */
const sp = (texto: string) => Date.parse(`2026-${texto}:00-03:00`);
const cliente = (em: string): Fala => ({ em: sp(em), quem: "cliente", user: null });
const pessoa = (em: string, user: string | null = "ana"): Fala => ({ em: sp(em), quem: "pessoa", user });
const ia = (em: string): Fala => ({ em: sp(em), quem: "ia", user: null });
const AGORA = sp("12-10T12:00");

describe("horário comercial", () => {
  it("abre na hora e já está fechado na hora de fechar", () => {
    expect(relogio.aberto(sp("12-02T08:59"))).toBe(false);
    expect(relogio.aberto(sp("12-02T09:00"))).toBe(true);
    expect(relogio.aberto(sp("12-02T17:59"))).toBe(true);
    expect(relogio.aberto(sp("12-02T18:00"))).toBe(false);
    expect(relogio.aberto(sp("12-05T12:00"))).toBe(false);
    expect(relogio.aberto(sp("12-06T10:00"))).toBe(false);
  });

  it("17:50 até 9:10 do dia útil seguinte são 20 minutos", () => {
    expect(relogio.segundosAbertos(sp("12-02T17:50"), sp("12-03T09:10"))).toBe(20 * 60);
  });

  it("de sexta à tarde a segunda conta o sábado de manhã e pula o domingo", () => {
    expect(relogio.segundosAbertos(sp("12-04T17:00"), sp("12-07T10:00"))).toBe(5 * 3600);
  });

  it("feriado nacional não conta, e conta se a empresa abre nele", () => {
    // 25/12/2026 cai numa sexta.
    expect(relogio.aberto(sp("12-25T10:00"))).toBe(false);
    expect(relogio.segundosAbertos(sp("12-24T17:30"), sp("12-26T09:30"))).toBe(3600);
    const abre = new RelogioComercial({ ...HORARIO, fecha_em_feriado: false }, "America/Sao_Paulo");
    expect(abre.aberto(sp("12-25T10:00"))).toBe(true);
  });

  it("recesso não conta: nem o primeiro nem o último dia, e a conta volta na reabertura", () => {
    const comRecesso = new RelogioComercial(
      { ...HORARIO, periodos_fechados: [{ de: "2026-12-24", ate: "2027-01-03" }] },
      "America/Sao_Paulo",
    );
    const em = (texto: string) => Date.parse(`${texto}:00-03:00`);
    expect(comRecesso.aberto(em("2026-12-23T17:59"))).toBe(true);
    expect(comRecesso.aberto(em("2026-12-24T10:00"))).toBe(false);
    expect(comRecesso.aberto(em("2026-12-30T10:00"))).toBe(false);
    expect(comRecesso.aberto(em("2027-01-02T10:00"))).toBe(false);
    expect(comRecesso.aberto(em("2027-01-04T09:00"))).toBe(true);
    expect(comRecesso.segundosAbertos(em("2026-12-23T17:30"), em("2027-01-04T09:10"))).toBe(40 * 60);
    expect(comRecesso.noExpediente(em("2026-12-28T10:00"))).toBe(em("2027-01-04T09:00"));

    // Quem escreveu no recesso não pesa na meta; quem a IA respondeu também não.
    const falas: Fala[] = [
      { em: em("2026-12-28T10:00"), quem: "cliente", user: null },
      { em: em("2027-01-04T11:00"), quem: "pessoa", user: "ana" },
    ];
    expect(esperas(falas, comRecesso, em("2027-01-05T10:00"))[0]).toMatchObject({ segundos: null, inicio: null, fora: true });
  });

  it("período fechado com data impossível ou invertida é recusado", () => {
    const com = (de: string, ate: string) => lerHorarioComercial({ horario_comercial: { ...HORARIO, periodos_fechados: [{ de, ate }] } });
    expect(com("2026-12-24", "2027-01-03")?.periodos_fechados).toEqual([{ de: "2026-12-24", ate: "2027-01-03" }]);
    expect(com("2026-12-24", "2026-12-24")).not.toBeNull();
    expect(com("2027-01-03", "2026-12-24")).toBeNull();
    expect(com("2026-02-30", "2026-03-02")).toBeNull();
    expect(com("", "")).toBeNull();
  });

  it("sem configuração válida devolve null, nunca um expediente inventado", () => {
    expect(lerHorarioComercial(null)).toBeNull();
    expect(lerHorarioComercial({ horario_comercial: { dias: [] } })).toBeNull();
    const invertido = [...HORARIO.dias];
    invertido[1] = { abre: "18:00", fecha: "09:00" };
    expect(lerHorarioComercial({ horario_comercial: { ...HORARIO, dias: invertido } })).toBeNull();
    expect(lerHorarioComercial({ horario_comercial: { ...HORARIO, dias: Array(7).fill(null) } })).toBeNull();
    expect(lerHorarioComercial({ horario_comercial: HORARIO })).toEqual(HORARIO);
  });
});

describe("esperas de uma conversa", () => {
  it("conta da primeira mensagem do cliente até a resposta da pessoa", () => {
    const [e] = esperas([cliente("12-02T10:00"), cliente("12-02T10:05"), pessoa("12-02T10:12")], relogio, AGORA);
    expect(e).toMatchObject({ segundos: 720, nova: true, respondeu: "pessoa", user: "ana", fora: false });
  });

  it("sequência inteira fora do horário não tem tempo de resposta", () => {
    const [e] = esperas([cliente("12-02T22:00"), pessoa("12-03T09:30")], relogio, AGORA);
    expect(e).toMatchObject({ segundos: null, inicio: null, fora: true, passouDaPrimeiraHora: false });
    const [tarde] = esperas([cliente("12-02T22:00"), pessoa("12-03T10:01")], relogio, AGORA);
    expect(tarde).toMatchObject({ segundos: null, passouDaPrimeiraHora: true });
  });

  it("quem insiste depois de abrir é contado a partir da mensagem dentro do horário", () => {
    const [e] = esperas([cliente("12-02T22:00"), cliente("12-03T09:20"), pessoa("12-03T09:30")], relogio, AGORA);
    expect(e).toMatchObject({ segundos: 600, fora: true, nova: true });
  });

  it("resposta da IA encerra a espera sem contar para a equipe", () => {
    const r = esperas([cliente("12-02T10:00"), ia("12-02T10:01"), pessoa("12-02T15:00")], relogio, AGORA);
    expect(r).toHaveLength(1);
    expect(r[0]?.respondeu).toBe("ia");
  });

  it("12 horas de silêncio abrem um novo atendimento", () => {
    const r = esperas(
      [
        cliente("12-02T10:00"),
        pessoa("12-02T10:05"),
        cliente("12-02T11:00"),
        pessoa("12-02T11:10"),
        cliente("12-03T10:00"),
        pessoa("12-03T10:02"),
      ],
      relogio,
      AGORA,
    );
    expect(r.map((e) => e.nova)).toEqual([true, false, true]);
  });
});

describe("resumo do período", () => {
  const conversa = (falas: Fala[], extra: Partial<ConversaMedida> = {}): ConversaMedida => ({
    dono: "ana",
    aberta: true,
    falas,
    ...extra,
  });
  const resumir = (conversas: ConversaMedida[], pendentes: ConversaMedida[] = [], dono: string | null = null, agora = AGORA) =>
    resumirAtendimento({ conversas, pendentes, relogio, de: sp("12-01T00:00"), ate: sp("12-11T00:00"), agora, dono });

  it("exatamente 15 minutos está na meta; um segundo a mais, não", () => {
    const r = resumir([
      conversa([cliente("12-02T10:00"), pessoa("12-02T10:15")]),
      conversa([cliente("12-02T10:00"), { em: sp("12-02T10:15") + 1000, quem: "pessoa", user: "ana" }]),
    ]);
    expect(r.primeira).toEqual({ total: 2, na_meta: 1, mediana_segundos: 901 });
  });

  it("quem nunca foi respondido pesa contra a meta, mas não inventa mediana", () => {
    const r = resumir([conversa([cliente("12-02T10:00")])]);
    expect(r.primeira).toEqual({ total: 1, na_meta: 0, mediana_segundos: null });
  });

  it("conversa encerrada sem resposta não conta", () => {
    const r = resumir([conversa([cliente("12-02T10:00")], { aberta: false })]);
    expect(r.primeira.total).toBe(0);
    expect(r.atendentes).toEqual([]);
  });

  it("a espera é de quem respondeu; pelo celular, do responsável pela conversa", () => {
    const conversas = [
      conversa([cliente("12-02T10:00"), pessoa("12-02T10:05", "bia")]),
      conversa([cliente("12-02T10:00"), pessoa("12-02T10:10", null)]),
    ];
    expect(resumir(conversas).atendentes.map((a) => a.user_id)).toEqual(["ana", "bia"]);
    expect(resumir(conversas, [], "bia").primeira).toEqual({ total: 1, na_meta: 1, mediana_segundos: 300 });
  });

  it("mostra à parte o que chegou fora do horário, sem pesar na meta", () => {
    const r = resumir([
      conversa([cliente("12-02T22:00"), pessoa("12-03T09:30")]),
      conversa([cliente("12-02T22:00"), pessoa("12-03T11:00")]),
    ]);
    expect(r.fora_do_horario).toEqual({ recebidas: 2, passaram_da_primeira_hora: 1 });
    expect(r.primeira.total).toBe(0);
    expect(r.atendentes).toEqual([]);
  });

  it("agora: separa quem espera no expediente de quem escreveu com a empresa fechada", () => {
    const pendentes = [
      conversa([cliente("12-09T10:00")]),
      conversa([cliente("12-10T11:50")]),
      conversa([cliente("12-09T21:00")]),
      conversa([cliente("12-09T21:00")], { dono: "bia" }),
    ];
    expect(resumir([], pendentes).agora).toEqual({
      sem_resposta: 2,
      acima_da_meta: 1,
      maior_espera_segundos: 11 * 3600,
      fora_do_horario_sem_resposta: 2,
    });
    // Às 9:40, a primeira hora ainda não passou.
    expect(resumir([], [pendentes[2]!], null, sp("12-10T09:40")).agora.fora_do_horario_sem_resposta).toBe(0);
  });

  it("espera que começou antes da janela não entra", () => {
    const r = resumir([conversa([{ em: Date.parse("2026-11-30T13:00:00Z"), quem: "cliente", user: null }, pessoa("12-02T10:00")])]);
    expect(r.primeira.total).toBe(0);
  });
});
