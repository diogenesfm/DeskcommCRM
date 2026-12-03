import { describe, expect, it, vi } from "vitest";

import {
  processarEventoDeEtapa,
  tipoPelaEtapa,
  type CorpoDoEvento,
  type DadosDoContato,
  type DadosDoLead,
  type DepsDosEventos,
  type RegistroDoEvento,
} from "@/lib/integracoes/parceiros/eventos";

const AGORA = new Date("2026-12-03T13:00:00Z");

function contato(extra: Partial<DadosDoContato> = {}): DadosDoContato {
  return {
    id: "ct-1",
    nome: "Joana Pereira Lima",
    telefone: "+5562999990000",
    codigo: "UBR-001",
    etiquetas: [],
    anonimizado: false,
    ...extra,
  };
}

function lead(extra: Partial<DadosDoLead> = {}): DadosDoLead {
  return {
    contactId: "ct-1",
    titulo: "Botox",
    valorCents: 150000,
    motivoDaPerda: "preço",
    nomeDaEtapa: "Novo",
    etapaGanha: false,
    etapaPerdida: false,
    ...extra,
  };
}

function deps(opcoes: { lead?: DadosDoLead; contato?: DadosDoContato | null; http?: number[] } = {}) {
  const registros = new Map<string, RegistroDoEvento>();
  const respostas = [...(opcoes.http ?? [200])];
  let n = 0;
  const postar = vi.fn(async (_c: CorpoDoEvento) => ({ http: respostas.shift() ?? 200, texto: "" }));
  const d: DepsDosEventos = {
    agora: () => AGORA,
    novoId: () => `evento-${++n}`,
    lerLead: async () => opcoes.lead ?? lead(),
    lerAgendamento: async () => ({ contactId: "ct-1" }),
    lerContato: async () => (opcoes.contato === undefined ? contato() : opcoes.contato),
    registrar: async (contactId, corpo) => {
      const chave = `${contactId}:${corpo.tipo}`;
      const existente = registros.get(chave);
      if (existente) return existente;
      const novo: RegistroDoEvento = { id: corpo.evento_id, status: "pendente", tentativas: 0, corpo };
      registros.set(chave, novo);
      return novo;
    },
    marcar: async (id, campos) => {
      for (const r of registros.values()) if (r.id === id) Object.assign(r, campos);
    },
    postar,
  };
  return { d, postar, registros };
}

const evento = (tipoDoEvento: string) => ({
  id: "log-1",
  tipoDoEvento,
  entidadeId: "lead-1",
  criadoEm: "2026-12-02T17:30:00Z",
});

describe("avisos de etapa ao Parceiros", () => {
  it("fechou leva valor e procedimento, só o primeiro nome e a data com fuso", async () => {
    const { d, postar } = deps();
    expect(await processarEventoDeEtapa(d, evento("lead.won"))).toEqual({ tipo: "enviado" });
    expect(postar.mock.calls[0]?.[0]).toEqual({
      evento_id: "evento-1",
      tipo: "fechou",
      telefone: "62999990000",
      nome: "Joana",
      codigo: "UBR-001",
      data: "2026-12-02T14:30:00-03:00",
      valor: 1500,
      procedimento: "Botox",
    });
  });

  it("perdido leva o motivo e nada de valor", async () => {
    const { d, postar } = deps();
    await processarEventoDeEtapa(d, evento("lead.lost"));
    const corpo = postar.mock.calls[0]?.[0];
    expect(corpo).toMatchObject({ tipo: "perdido", motivo: "preço" });
    expect(corpo).not.toHaveProperty("valor");
    expect(corpo).not.toHaveProperty("procedimento");
  });

  it("contato e agendou e compareceu", async () => {
    const { d, postar } = deps();
    await processarEventoDeEtapa(d, evento("lead.created"));
    await processarEventoDeEtapa(d, evento("appointment.created"));
    await processarEventoDeEtapa(d, evento("appointment.completed"));
    expect(postar.mock.calls.map((c) => c[0].tipo)).toEqual(["contato", "agendou", "compareceu"]);
  });

  it("etapa do kanban vira tipo pelo nome", () => {
    expect(tipoPelaEtapa("Agendado")).toBe("agendou");
    expect(tipoPelaEtapa("Consulta realizada")).toBe("compareceu");
    expect(tipoPelaEtapa("Compareceu")).toBe("compareceu");
    expect(tipoPelaEtapa("Em negociação")).toBeNull();
  });

  it("mudança para etapa de ganho não duplica o fechou", async () => {
    const { d, postar } = deps({ lead: lead({ etapaGanha: true, nomeDaEtapa: "Ganho" }) });
    expect(await processarEventoDeEtapa(d, evento("lead.stage_changed"))).toMatchObject({ tipo: "ignorado" });
    expect(postar).not.toHaveBeenCalled();
  });

  it("lead fora do programa nunca sai do CRM", async () => {
    const { d, postar } = deps({ contato: contato({ codigo: null, etiquetas: [] }) });
    expect(await processarEventoDeEtapa(d, evento("lead.created"))).toEqual({
      tipo: "ignorado",
      motivo: "fora_do_programa",
    });
    expect(postar).not.toHaveBeenCalled();
  });

  it("a etiqueta do programa basta, mesmo sem código", async () => {
    const { d, postar } = deps({ contato: contato({ codigo: null, etiquetas: ["Programa de Parceiros"] }) });
    await processarEventoDeEtapa(d, evento("lead.created"));
    expect(postar.mock.calls[0]?.[0].codigo).toBeNull();
  });

  it("contato anonimizado não sai", async () => {
    const { d, postar } = deps({ contato: contato({ anonimizado: true }) });
    await processarEventoDeEtapa(d, evento("lead.created"));
    expect(postar).not.toHaveBeenCalled();
  });

  it("falha repete com o MESMO corpo e espera crescente", async () => {
    const { d, postar, registros } = deps({ http: [500, 200] });
    const primeiro = await processarEventoDeEtapa(d, evento("lead.won"));
    expect(primeiro).toEqual({ tipo: "tentar_de_novo", quando: new Date(AGORA.getTime() + 60_000) });
    // O lead mudou de valor entre uma tentativa e outra: o corpo gravado vence.
    d.lerLead = async () => lead({ valorCents: 999999 });
    const segundo = await processarEventoDeEtapa(d, { ...evento("lead.won"), id: "log-2" });
    // Registro já existe e está pendente: reenvia o corpo gravado.
    expect(segundo).toEqual({ tipo: "enviado" });
    expect(postar.mock.calls[1]?.[0]).toEqual(postar.mock.calls[0]?.[0]);
    expect([...registros.values()][0]?.tentativas).toBe(2);
  });

  it("404 do Parceiros = indicação desconhecida, não repete", async () => {
    const { d } = deps({ http: [404] });
    expect(await processarEventoDeEtapa(d, evento("lead.created"))).toEqual({ tipo: "sem_indicacao" });
  });

  it("aviso já entregue não sai de novo", async () => {
    const { d, postar } = deps();
    await processarEventoDeEtapa(d, evento("lead.created"));
    expect(await processarEventoDeEtapa(d, evento("lead.created"))).toEqual({
      tipo: "ignorado",
      motivo: "ja_enviado",
    });
    expect(postar).toHaveBeenCalledTimes(1);
  });
});
