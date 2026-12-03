import { describe, expect, it, vi } from "vitest";

import {
  receberPedido,
  type CamposDoPedido,
  type DepsDoPedido,
  type PedidoValido,
  type ResultadoDoEnvio,
  type SituacaoDoContato,
} from "@/lib/integracoes/parceiros/pedido";

const DENTRO = new Date("2026-12-03T10:00:00-03:00");
const FORA = new Date("2026-12-03T22:00:00-03:00");

function pedido(extra: Record<string, unknown> = {}) {
  return {
    id: "3f1c9a52-6b0e-4e8f-9a51-0c2b7d1e4a10",
    telefone: "62999990000",
    texto: "Seu voucher vence amanhã.",
    modelo: "lembrete_voucher",
    parametros: [],
    origem: "lembrete_voucher",
    ...extra,
  };
}

function deps(opcoes: {
  agora?: Date;
  situacao?: SituacaoDoContato | null;
  envio?: ResultadoDoEnvio;
} = {}) {
  const reservados = new Set<string>();
  const marcas: Array<[string, CamposDoPedido]> = [];
  const enviar = vi.fn(
    async (_p: PedidoValido, _r: string): Promise<ResultadoDoEnvio> =>
      opcoes.envio ?? { ok: true, messageId: "msg-1", conversationId: "conv-1", contactId: "ct-1", status: "sent" },
  );
  const agendarFila = vi.fn(async (_id: string, _quando: Date) => undefined);
  const liberar = vi.fn(async (id: string) => {
    reservados.delete(id.replace(/^reserva-/, ""));
  });
  const d: DepsDoPedido = {
    agora: () => opcoes.agora ?? DENTRO,
    reservar: async (p) => {
      if (reservados.has(p.pedidoId)) return "repetido";
      reservados.add(p.pedidoId);
      return { id: `reserva-${p.pedidoId}` };
    },
    marcar: async (id, campos) => {
      marcas.push([id, campos]);
    },
    liberar,
    situacaoDoContato: async () => opcoes.situacao ?? null,
    enviar,
    agendarFila,
  };
  return { d, marcas, enviar, agendarFila, liberar };
}

describe("pedido de envio do Parceiros", () => {
  it("dentro do horário envia e responde enviado com o id da mensagem", async () => {
    const { d, enviar } = deps();
    const r = await receberPedido(d, pedido());
    expect(r).toEqual({ http: 200, corpo: { status: "enviado", mensagem_id: "msg-1" } });
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(enviar.mock.calls[0]?.[0].telefone).toBe("62999990000");
  });

  it("idempotência: o mesmo id responde 409 e não manda de novo", async () => {
    const { d, enviar } = deps();
    await receberPedido(d, pedido());
    const r = await receberPedido(d, pedido({ texto: "outro texto" }));
    expect(r).toEqual({ http: 409, corpo: { erro: "id_repetido" } });
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it("fora do horário guarda e responde na_fila, agendado para as 8h", async () => {
    const { d, enviar, agendarFila } = deps({ agora: FORA });
    const r = await receberPedido(d, pedido());
    expect(r.http).toBe(200);
    expect(r.corpo).toMatchObject({ status: "na_fila" });
    expect(enviar).not.toHaveBeenCalled();
    expect(agendarFila.mock.calls[0]?.[1].toISOString()).toBe("2026-12-04T11:00:00.000Z");
  });

  it("opt-out: contato bloqueado recebe 422 e nada sai", async () => {
    const { d, enviar } = deps({ situacao: { bloqueado: true, pessoal: false, semWhatsapp: false } });
    expect(await receberPedido(d, pedido())).toEqual({ http: 422, corpo: { motivo: "optout" } });
    expect(enviar).not.toHaveBeenCalled();
  });

  it("opt-out também quando o envio recusa por bloqueio", async () => {
    const { d } = deps({ envio: { ok: false, tipo: "optout", detalhe: "blocked" } });
    expect(await receberPedido(d, pedido())).toEqual({ http: 422, corpo: { motivo: "optout" } });
  });

  it("sem WhatsApp responde 422 sem_whatsapp", async () => {
    const { d } = deps({ envio: { ok: false, tipo: "sem_whatsapp", detalhe: "numero_sem_whatsapp" } });
    expect(await receberPedido(d, pedido())).toEqual({ http: 422, corpo: { motivo: "sem_whatsapp" } });
  });

  it("número inválido responde 422 numero_invalido sem reservar", async () => {
    const { d, enviar } = deps();
    expect(await receberPedido(d, pedido({ telefone: "1234" }))).toEqual({
      http: 422,
      corpo: { motivo: "numero_invalido" },
    });
    expect(enviar).not.toHaveBeenCalled();
  });

  it("corpo fora do formato responde 400", async () => {
    const { d } = deps();
    const r = await receberPedido(d, pedido({ id: "nao-e-uuid", origem: "outra" }));
    expect(r.http).toBe(400);
  });

  it("limite do número: vai para a fila do CRM e responde na_fila (nunca 429, que viraria 409)", async () => {
    const libera = new Date(DENTRO.getTime() + 30 * 60_000);
    const { d, agendarFila } = deps({ envio: { ok: false, tipo: "temporario", detalhe: "rate", liberaEm: libera } });
    const r = await receberPedido(d, pedido());
    expect(r).toMatchObject({ http: 200, corpo: { status: "na_fila" } });
    expect(agendarFila.mock.calls[0]?.[1]).toEqual(libera);
  });

  it("falha do banco ao reservar responde 503", async () => {
    const { d } = deps();
    d.reservar = async () => {
      throw new Error("db");
    };
    expect(await receberPedido(d, pedido())).toEqual({ http: 503, corpo: { erro: "indisponivel" } });
  });

  it("sem como agendar a fila, libera a reserva e responde 503 (o Parceiros pode repetir o id)", async () => {
    const { d, liberar } = deps({ agora: FORA });
    d.agendarFila = async () => {
      throw new Error("db");
    };
    expect(await receberPedido(d, pedido())).toEqual({ http: 503, corpo: { erro: "indisponivel" } });
    expect(liberar).toHaveBeenCalledTimes(1);
    // Liberado: a repetição do mesmo id é aceita.
    d.agendarFila = async () => undefined;
    expect((await receberPedido(d, pedido())).http).toBe(200);
  });

  it("conta suspensa não vira opt-out: libera a reserva e responde 503", async () => {
    const { d, liberar, marcas } = deps({ envio: { ok: false, tipo: "org_parada", detalhe: "org_suspended" } });
    expect(await receberPedido(d, pedido())).toEqual({ http: 503, corpo: { erro: "indisponivel" } });
    expect(marcas.at(-1)?.[1]).toMatchObject({ status: "falhou", motivo: "org_parada" });
    expect(liberar).toHaveBeenCalledTimes(1);
  });

  it("falha incerta do transporte não manda de novo: registra e responde na_fila", async () => {
    const { d, agendarFila, marcas } = deps({ envio: { ok: false, tipo: "incerto", detalhe: "failed" } });
    const r = await receberPedido(d, pedido());
    expect(r).toMatchObject({ http: 200, corpo: { status: "na_fila" } });
    expect(agendarFila).not.toHaveBeenCalled();
    expect(marcas.at(-1)?.[1].status).toBe("falhou");
  });
});
