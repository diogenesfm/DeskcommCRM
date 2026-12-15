/**
 * MCP — mensagens agendadas: agendar (texto, mídia, rotina), listar e cancelar.
 *
 * O que cada caso prova:
 *  - a linha gravada é a MESMA que o Inbox grava (o cron não distingue a porta),
 *    com o autor = quem provisionou o token, nunca o id do token;
 *  - "daqui N minutos" vira hora de parede no fuso, no minuto cheio seguinte;
 *  - mídia exige arquivo, texto exige corpo, horário no passado é recusado;
 *  - conversa de conexão PRIVADA some para a integração (não agenda, não lista,
 *    não cancela), com o mesmo "não encontrada" de conversa inexistente;
 *  - token sem pessoa por trás não agenda.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const privada = { valor: false };
vi.mock("@/lib/channels/acesso-ao-canal", () => ({
  atorSemAcessoAoPrivado: (ator: { type: string }) => ator.type !== "user",
  conexaoEhPrivada: vi.fn(async () => privada.valor),
  idsDeConexoesPrivadas: vi.fn(async () => (privada.valor ? ["canal-privado"] : [])),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { ApiError } from "@/lib/api/types";
import type { McpContext } from "@/lib/mcp/types";

import {
  crmCancelScheduledMessage,
  crmListScheduledMessages,
  crmScheduleMessage,
  inicioLocalDaquiA,
} from "./mensagens-agendadas";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSA = "44444444-4444-4444-8444-444444444444";
const AGENDAMENTO = "55555555-5555-4555-8555-555555555555";

interface Chamada {
  tabela: string;
  op: "select" | "insert" | "update";
  filtros: Array<[string, unknown]>;
  valores?: Record<string, unknown>;
}

/** Supabase falso: guarda cada chamada e responde por tabela. */
function bancoFalso(respostas: {
  conversa?: Record<string, unknown> | null;
  criadoPor?: string | null;
  agendamento?: Record<string, unknown> | null;
  atualizadas?: number;
  lista?: unknown[];
}) {
  const chamadas: Chamada[] = [];
  function construtor(tabela: string) {
    const c: Chamada = { tabela, op: "select", filtros: [] };
    chamadas.push(c);
    const resultado = () => {
      if (tabela === "conversations") return { data: respostas.conversa ?? null, error: null };
      if (tabela === "api_tokens") return { data: { created_by: respostas.criadoPor ?? null }, error: null };
      if (c.op === "insert") return { data: { id: AGENDAMENTO, scheduled_at: "x", status: "agendada" }, error: null };
      if (c.op === "update") return { data: Array.from({ length: respostas.atualizadas ?? 1 }, () => ({ id: AGENDAMENTO })), error: null };
      if (c.filtros.some(([k]) => k === "id")) return { data: respostas.agendamento ?? null, error: null };
      return { data: respostas.lista ?? [], error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => (c.filtros.push([k, v]), q),
      not: (k: string, op: string, v: unknown) => (c.filtros.push([`not:${k}:${op}`, v]), q),
      or: (v: string) => (c.filtros.push(["or", v]), q),
      order: () => q,
      limit: () => q,
      insert: (v: Record<string, unknown>) => ((c.op = "insert"), (c.valores = v), q),
      update: (v: Record<string, unknown>) => ((c.op = "update"), (c.valores = v), q),
      maybeSingle: async () => resultado(),
      single: async () => resultado(),
      then: (ok: (r: unknown) => unknown, erro?: (e: unknown) => unknown) => Promise.resolve(resultado()).then(ok, erro),
    };
    return q;
  }
  return { cliente: { from: construtor }, chamadas };
}

function contexto(supabase: unknown): McpContext {
  return {
    organizationId: ORG,
    role: "agent",
    actor: { type: "api_token", id: "tok-1", role: "agent" },
    apiTokenId: "tok-1",
    requestId: "req-1",
    supabase,
  } as unknown as McpContext;
}

const CONVERSA_OK = { id: CONVERSA, contact_id: "contato-1", channel_session_id: "canal-1" };
const insercao = (chamadas: Chamada[]) => chamadas.find((c) => c.tabela === "mensagens_agendadas" && c.op === "insert");

beforeEach(() => {
  privada.valor = false;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-08T06:23:20.000Z")); // 03:23:20 em São Paulo
});
afterEach(() => vi.useRealTimers());

describe("inicioLocalDaquiA", () => {
  it("vira hora de parede no fuso, no próximo minuto cheio", () => {
    expect(inicioLocalDaquiA(1, "America/Sao_Paulo")).toBe("2026-12-08T03:25");
    expect(inicioLocalDaquiA(60, "America/Sao_Paulo")).toBe("2026-12-08T04:24");
    expect(inicioLocalDaquiA(60 * 24, "UTC")).toBe("2026-12-09T06:24");
  });
});

describe("crm_schedule_message", () => {
  it("agenda texto formatado daqui a N minutos, com o autor do token", async () => {
    const { cliente, chamadas } = bancoFalso({ conversa: CONVERSA_OK, criadoPor: "pessoa-1" });
    const r = await crmScheduleMessage.handler(
      { conversation_id: CONVERSA, body: "*Hello* _World_", in_minutes: 2 } as never,
      contexto(cliente),
    );
    expect(r).toMatchObject({ scheduled_message_id: AGENDAMENTO, inicio_local: "2026-12-08T03:26", tz: "America/Sao_Paulo" });
    expect(insercao(chamadas)?.valores).toMatchObject({
      organization_id: ORG,
      conversation_id: CONVERSA,
      contact_id: "contato-1",
      channel_session_id: "canal-1",
      body: "*Hello* _World_",
      tipo: "text",
      recorrencia: "nenhuma",
      created_by_user_id: "pessoa-1",
      scheduled_at: "2026-12-08T06:26:00.000Z",
    });
  });

  it("agenda imagem sem legenda como rotina semanal", async () => {
    const { cliente, chamadas } = bancoFalso({ conversa: CONVERSA_OK, criadoPor: "pessoa-1" });
    await crmScheduleMessage.handler(
      {
        conversation_id: CONVERSA,
        type: "image",
        media_url: "https://exemplo.com/promo.jpg",
        media_mime: "image/jpeg",
        inicio_local: "2026-12-14T09:00",
        recorrencia: "semanal",
      } as never,
      contexto(cliente),
    );
    expect(insercao(chamadas)?.valores).toMatchObject({
      tipo: "image",
      body: "",
      media_url: "https://exemplo.com/promo.jpg",
      recorrencia: "semanal",
      inicio_local: "2026-12-14T09:00",
      scheduled_at: "2026-12-14T12:00:00.000Z",
    });
  });

  it.each([
    [{ type: "video", in_minutes: 5 }, /media_url/],
    [{ body: "", in_minutes: 5 }, /body é obrigatório/],
    [{ body: "oi" }, /inicio_local.*OU in_minutes/],
    [{ body: "oi", inicio_local: "2026-12-08T03:00" }, /já passou/],
    [{ body: "oi", in_minutes: 5, recorrencia: "a_cada_n_dias" }, /intervalo_dias/],
    [{ body: "oi", in_minutes: 5, tz: "Lua/Base" }, /Fuso inválido/],
  ])("recusa pedido incompleto %#", async (extra, motivo) => {
    const { cliente, chamadas } = bancoFalso({ conversa: CONVERSA_OK, criadoPor: "pessoa-1" });
    const promessa = crmScheduleMessage.handler({ conversation_id: CONVERSA, ...extra } as never, contexto(cliente));
    await expect(promessa).rejects.toBeInstanceOf(ApiError);
    await expect(promessa).rejects.toThrow(motivo);
    expect(insercao(chamadas)).toBeUndefined();
  });

  it("conversa de conexão privada: não encontrada, nada gravado", async () => {
    privada.valor = true;
    const { cliente, chamadas } = bancoFalso({ conversa: CONVERSA_OK, criadoPor: "pessoa-1" });
    await expect(
      crmScheduleMessage.handler({ conversation_id: CONVERSA, body: "oi", in_minutes: 5 } as never, contexto(cliente)),
    ).rejects.toThrow(/Conversa não encontrada/);
    expect(insercao(chamadas)).toBeUndefined();
  });

  it("token sem pessoa por trás não agenda", async () => {
    const { cliente, chamadas } = bancoFalso({ conversa: CONVERSA_OK, criadoPor: null });
    await expect(
      crmScheduleMessage.handler({ conversation_id: CONVERSA, body: "oi", in_minutes: 5 } as never, contexto(cliente)),
    ).rejects.toThrow(/não tem uma pessoa da equipe/);
    expect(insercao(chamadas)).toBeUndefined();
  });
});

describe("crm_list_scheduled_messages", () => {
  it("tira as conexões privadas da lista da integração", async () => {
    privada.valor = true;
    const { cliente, chamadas } = bancoFalso({ lista: [{ id: AGENDAMENTO }] });
    const r = await crmListScheduledMessages.handler({ status: "agendada" } as never, contexto(cliente));
    expect(r).toEqual({ scheduled_messages: [{ id: AGENDAMENTO }] });
    const filtros = chamadas[0]!.filtros;
    expect(filtros).toContainEqual(["organization_id", ORG]);
    expect(filtros).toContainEqual(["status", "agendada"]);
    expect(filtros).toContainEqual(["not:channel_session_id:in", "(canal-privado)"]);
  });
});

describe("crm_cancel_scheduled_message", () => {
  it("cancela só o que ainda não saiu nem está saindo", async () => {
    const { cliente, chamadas } = bancoFalso({ agendamento: { id: AGENDAMENTO, conversation_id: CONVERSA }, conversa: CONVERSA_OK });
    const r = await crmCancelScheduledMessage.handler({ scheduled_message_id: AGENDAMENTO } as never, contexto(cliente));
    expect(r).toEqual({ scheduled_message_id: AGENDAMENTO, status: "cancelada" });
    const upd = chamadas.find((c) => c.op === "update")!;
    expect(upd.valores).toMatchObject({ status: "cancelada", motivo: "cancelada_pelo_atendente" });
    expect(upd.filtros).toContainEqual(["status", "agendada"]);
    expect(upd.filtros.some(([k]) => k === "or")).toBe(true);
  });

  it("agendamento de conexão privada: não encontrado, nada cancelado", async () => {
    privada.valor = true;
    const { cliente, chamadas } = bancoFalso({ agendamento: { id: AGENDAMENTO, conversation_id: CONVERSA }, conversa: CONVERSA_OK });
    await expect(
      crmCancelScheduledMessage.handler({ scheduled_message_id: AGENDAMENTO } as never, contexto(cliente)),
    ).rejects.toThrow(/não encontrado/);
    expect(chamadas.some((c) => c.op === "update")).toBe(false);
  });
});
