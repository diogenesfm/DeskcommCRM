import { describe, expect, it } from "vitest";

import { RelogioComercial, type HorarioComercial } from "@/lib/horario-comercial/horario";
import {
  chaveDaEspera,
  decidirAvisos,
  duracaoCurta,
  horaDeLembrar,
  nomeNoAviso,
  responsaveisPela,
  soEncerra,
  type EsperaAberta,
  type MembroDosAvisos,
} from "./pendencias";

const TZ = "America/Sao_Paulo";
const util = { abre: "09:00", fecha: "19:00" };
const horario: HorarioComercial = {
  dias: [null, util, util, util, util, util, { abre: "09:00", fecha: "12:00" }],
  fecha_em_feriado: true,
  meta_minutos: 15,
};
const relogio = new RelogioComercial(horario, TZ);
/** Segunda-feira, 4 de janeiro de 2027. */
const DIA = "2027-01-04";
const em = (hora: string, dia = DIA) => Date.parse(`${dia}T${hora}:00-03:00`);
const texto = (t: string) => [{ tipo: "text", texto: t }];

const ana: MembroDosAvisos = { id: "ana", nome: "Ana Luiza", telefone: "+5562900000001", user_id: "u-ana", gestor: false, recebe_pendencias: true, conexoes: ["c1"] };
const gil: MembroDosAvisos = { id: "gil", nome: "Gil", telefone: "+5562900000002", user_id: "u-gil", gestor: true, recebe_pendencias: true, conexoes: [] };

const espera = (id: string, chegou: number, mais: Partial<EsperaAberta> = {}): EsperaAberta => ({
  conversation_id: id,
  channel_session_id: "c1",
  responsavel: null,
  nome: "Maria Souza",
  chegou,
  textos: texto("quanto custa?"),
  ...mais,
});

function rodar(agora: number, extra: Partial<Parameters<typeof decidirAvisos>[0]> = {}, dia = DIA) {
  return decidirAvisos({
    agora,
    parede: {
      dia,
      hora: new Date(agora - 3 * 3_600_000).toISOString().slice(11, 16),
      instanteDe: (h) => em(h, dia),
    },
    relogio,
    opcoes: { sem_resposta: true, abertura: true, resumo_do_gestor: true },
    membros: [ana, gil],
    esperas: [],
    enviosDeHoje: [],
    jaAvisadas: new Set(),
    tarefasAtrasadas: new Map(),
    linkBase: "https://crm.exemplo.com/",
    ...extra,
  });
}

describe("soEncerra", () => {
  it.each(["ok", "Ok, obrigado!", "Muito obrigada 🙏", "tá bom, valeu", "👍", "Perfeito, até mais"])("%s não pede resposta", (t) => {
    expect(soEncerra(texto(t))).toBe(true);
  });
  it.each(["ok?", "ok, quanto fica?", "obrigado, mas o problema voltou", "ok 15h", "bom dia", "sim", "bom", "...", ""])("%s pede resposta", (t) => {
    expect(soEncerra(texto(t))).toBe(false);
  });
  it("figurinha encerra; foto sem legenda e pergunta antes do ok pedem resposta", () => {
    expect(soEncerra([{ tipo: "sticker", texto: null }])).toBe(true);
    expect(soEncerra([{ tipo: "image", texto: null }])).toBe(false);
    expect(soEncerra([...texto("tem horário?"), ...texto("ok")])).toBe(false);
    expect(soEncerra([])).toBe(false);
  });
});

describe("responsaveisPela", () => {
  const ze = { ...ana, id: "ze", user_id: "u-ze", conexoes: ["c2"], recebe_pendencias: false };
  const todos = [ana, gil, ze];
  const quem = (responsavel: string | null, canal: string | null) => responsaveisPela({ responsavel, channel_session_id: canal }, todos).map((m) => m.id);
  it("responsável, depois a conexão, depois o gestor", () => {
    expect(quem("u-ze", "c1")).toEqual(["ze"]);
    expect(quem(null, "c1")).toEqual(["ana"]);
    expect(quem("u-fora-da-equipe", "c1")).toEqual(["ana"]);
    expect(quem(null, "c9")).toEqual(["gil"]);
    expect(quem(null, null)).toEqual(["gil"]);
  });
  it("quem não recebe avisos segue responsável: nada cai no gestor", () => {
    const r = rodar(em("11:00"), { membros: todos, esperas: [espera("x", em("10:00"), { channel_session_id: "c2" })] });
    expect(r).toEqual([]);
  });
});

describe("clientes sem resposta", () => {
  it("só depois da meta, agrupados numa mensagem", () => {
    const esperas = [espera("a", em("10:00")), espera("b", em("10:04"), { nome: "João" })];
    expect(rodar(em("10:14"), { esperas })).toEqual([]);
    const [aviso, ...resto] = rodar(em("10:20"), { esperas });
    expect(resto).toEqual([]);
    expect(aviso).toMatchObject({ tipo: "sem_resposta", membro: { id: "ana" } });
    expect(aviso!.clientes).toHaveLength(2);
    expect(aviso!.texto).toContain("Ana, 2 clientes esperam resposta");
    expect(aviso!.texto).toContain("Maria (20 min)");
    expect(aviso!.texto).toContain("https://crm.exemplo.com/app/inbox?id=a");
    expect(aviso!.texto).not.toContain("quanto custa");
    expect(aviso!.texto).not.toContain("Souza");
  });
  it("cada espera é avisada uma vez; espera nova do mesmo cliente avisa de novo", () => {
    const jaAvisadas = new Set([chaveDaEspera("ana", "a", em("10:00"))]);
    expect(rodar(em("11:00"), { esperas: [espera("a", em("10:00"))], jaAvisadas })).toEqual([]);
    expect(rodar(em("11:00"), { esperas: [espera("a", em("10:40"))], jaAvisadas })).toHaveLength(1);
  });
  it("respeita os 30 minutos e o limite de 8 por dia", () => {
    const esperas = [espera("a", em("10:00"))];
    const envio = (i: number, quando: number) => ({ membro_id: "ana", tipo: "sem_resposta" as const, chave: String(i), em: quando });
    expect(rodar(em("11:00"), { esperas, enviosDeHoje: [envio(1, em("10:31"))] })).toEqual([]);
    expect(rodar(em("11:01"), { esperas, enviosDeHoje: [envio(1, em("10:31"))] })).toHaveLength(1);
    const oito = Array.from({ length: 8 }, (_, i) => envio(i, em("09:10")));
    expect(rodar(em("11:00"), { esperas, enviosDeHoje: oito })).toEqual([]);
  });
  it("fora do expediente e no domingo, silêncio", () => {
    const esperas = [espera("a", em("18:00"))];
    expect(rodar(em("19:00"), { esperas, membros: [ana] })).toEqual([]);
    expect(rodar(em("08:59"), { esperas: [espera("a", em("18:00", "2027-01-03"))] })).toEqual([]);
    expect(rodar(em("10:00", "2027-01-03"), { esperas: [espera("a", em("09:00", "2027-01-02"))] }, "2027-01-03")).toEqual([]);
  });
  it("nomeia no máximo 10 e registra todos", () => {
    const esperas = Array.from({ length: 13 }, (_, i) => espera(`c${i}`, em("10:00") + i));
    const [aviso] = rodar(em("11:00"), { esperas });
    expect(aviso!.texto).toContain("e mais 3.");
    expect(aviso!.clientes).toHaveLength(13);
  });
});

describe("resumo da abertura", () => {
  const deSabado = espera("a", em("11:50", "2027-01-02"));
  it("traz quem espera desde antes e as tarefas atrasadas, uma vez", () => {
    const tarefasAtrasadas = new Map([["u-ana", 2]]);
    const [aviso] = rodar(em("09:03"), { esperas: [deSabado], tarefasAtrasadas });
    expect(aviso).toMatchObject({ tipo: "abertura", chave: DIA, tarefas: 2 });
    expect(aviso!.texto).toContain("1 cliente espera resposta");
    expect(aviso!.texto).toContain("2 tarefas atrasadas");
    const enviosDeHoje = [{ membro_id: "ana", tipo: "abertura" as const, chave: DIA, em: em("09:03") }];
    expect(rodar(em("09:25"), { esperas: [deSabado], tarefasAtrasadas, enviosDeHoje })).toEqual([]);
  });
  it("diz quantos follow-ups há para enviar hoje, mesmo sem outra pendência", () => {
    const [aviso] = rodar(em("09:03"), { followupsDeHoje: new Map([["ana", 3]]) });
    expect(aviso).toMatchObject({ tipo: "abertura", clientes: [] });
    expect(aviso!.texto).toContain("3 follow-ups para enviar hoje");
    expect(aviso!.texto).toContain("https://crm.exemplo.com/app/followup-de-anuncios");
  });
  it("sem pendência não há mensagem, e depois da primeira meia hora também não", () => {
    expect(rodar(em("09:03"))).toEqual([]);
    expect(rodar(em("09:40"), { tarefasAtrasadas: new Map([["u-ana", 2]]) })).toEqual([]);
  });
});

describe("resumo do gestor", () => {
  it("às 12h e às 17h, com quem espera há mais de 1 hora", () => {
    const esperas = [espera("a", em("10:00")), espera("b", em("10:30")), espera("c", em("11:30"))];
    const jaAvisadas = new Set(esperas.map((e) => chaveDaEspera("ana", e.conversation_id, e.chegou)));
    const r = rodar(em("12:05"), { esperas, jaAvisadas });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ tipo: "gestor", chave: `${DIA}T12:00`, membro: { id: "gil" } });
    expect(r[0]!.texto).toContain("2 clientes esperam há mais de 1 hora");
    expect(r[0]!.texto).toContain("• Ana: 2");
    expect(rodar(em("13:00"), { esperas, jaAvisadas })).toEqual([]);
  });
  it("no sábado sai só o das 12h, na hora de fechar", () => {
    const sab = "2027-01-02";
    const esperas = [espera("a", em("10:00", sab))];
    expect(rodar(em("12:02", sab), { esperas }, sab).map((a) => a.tipo)).toEqual(["gestor"]);
    expect(rodar(em("17:02", sab), { esperas }, sab)).toEqual([]);
  });
});

describe("textos", () => {
  it("o nome do cliente não leva link nem formatação", () => {
    expect(nomeNoAviso("*www.golpe.com/x* Silva")).toBe("wwwgolpecomx");
    expect(nomeNoAviso("  ")).toBe("Cliente sem nome");
    expect(nomeNoAviso("D’Ávila Neto")).toBe("D’Ávila");
  });
  it("duração curta", () => {
    expect([30, 1200, 3600, 5400, 90_000, 200_000].map(duracaoCurta)).toEqual(["1 min", "20 min", "1 h", "1 h 30 min", "1 dia", "2 dias"]);
  });
});

describe("lembrete do relatório", () => {
  const cfg = { ativo: true, lembrete_horario: "20:00", horario: "20:30", dias: [1, 2, 3, 4, 5], ultimo_lembrete: null };
  const as = (hora: string, diaDaSemana = 1) => ({ dia: DIA, hora, diaDaSemana });
  it("entre o lembrete e a checagem, uma vez por dia", () => {
    expect(horaDeLembrar(cfg, as("19:59"))).toBe(false);
    expect(horaDeLembrar(cfg, as("20:00"))).toBe(true);
    expect(horaDeLembrar(cfg, as("20:30"))).toBe(false);
    expect(horaDeLembrar({ ...cfg, ultimo_lembrete: DIA }, as("20:05"))).toBe(false);
    expect(horaDeLembrar(cfg, as("20:05", 6))).toBe(false);
    expect(horaDeLembrar({ ...cfg, lembrete_horario: null }, as("20:05"))).toBe(false);
  });
});
