import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const agendar = vi.hoisted(() => vi.fn());
vi.mock("@/lib/avisos-equipe/enviar-a-equipe", () => ({ agendarParaAEquipe: agendar }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { avisarPendencias, type ConfigDosAvisos } from "./pendencias-rotina";

const ORG = "org-1";
const FUSO = "America/Sao_Paulo";
const expediente = { abre: "09:00", fecha: "19:00" };
const horario_comercial = {
  dias: [null, expediente, expediente, expediente, expediente, expediente, { abre: "09:00", fecha: "12:00" }],
  fecha_em_feriado: true,
  meta_minutos: 15,
};
const empresa = { settings: { horario_comercial }, timezone: FUSO };
const cfg: ConfigDosAvisos = {
  organization_id: ORG,
  channel_session_id: "canal",
  sem_resposta: true,
  abertura: true,
  resumo_do_gestor: true,
  ligado_em: "2026-12-01T12:00:00Z",
  configurado_por: "dono",
};
/** Terça, 14:00 em São Paulo. */
const AGORA = new Date("2026-12-29T17:00:00Z");

type Linha = Record<string, unknown>;
interface Banco {
  tabelas: Record<string, Linha[]>;
  esperas: Linha[];
  erroNoInsert?: { code: string; message: string };
}

/** O mínimo do PostgREST que a rotina usa: igualdade filtra, o resto passa. */
function adminFalso(b: Banco): SupabaseClient {
  const consulta = (nome: string) => {
    const filtros: [string, unknown][] = [];
    let gravada: Linha | null = null;
    let erro: { code: string; message: string } | null = null;
    let apagar = false;
    const linhas = () => (b.tabelas[nome] ??= []).filter((l) => filtros.every(([c, v]) => l[c] === undefined || l[c] === v));
    const resolver = () => {
      if (apagar) {
        const fora = new Set(linhas());
        b.tabelas[nome] = b.tabelas[nome]!.filter((l) => !fora.has(l));
        return { data: null, error: null };
      }
      return { data: gravada ?? linhas(), error: erro };
    };
    const q: Record<string, unknown> = {};
    for (const m of ["select", "is", "in", "gte", "lt", "order", "limit", "update"]) q[m] = () => q;
    Object.assign(q, {
      eq: (c: string, v: unknown) => (filtros.push([c, v]), q),
      insert: (l: Linha) => {
        if (b.erroNoInsert) erro = b.erroNoInsert;
        else (b.tabelas[nome] ??= []).push((gravada = { id: `${nome}-${b.tabelas[nome]?.length ?? 0}`, ...l }));
        return q;
      },
      upsert: (ls: Linha[]) => ((b.tabelas[nome] ??= []).push(...ls), q),
      delete: () => ((apagar = true), q),
      single: async () => resolver(),
      maybeSingle: async () => ({ data: linhas()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(resolver()).then(ok),
    });
    return q;
  };
  return {
    from: consulta,
    rpc: () => ({ limit: async () => ({ data: b.esperas, error: null }) }),
  } as unknown as SupabaseClient;
}

const banco = (): Banco => ({
  tabelas: {
    channel_sessions: [{ id: "canal", status: "WORKING", phone_number: "+5562920025001" }],
    equipe_avisos: [{ id: "ana", nome: "Ana", telefone: "+5562981890001", user_id: "u-ana", gestor: false, recebe_pendencias: true }],
    equipe_conexoes: [{ membro_id: "ana", channel_session_id: "canal" }],
    user_organizations: [{ user_id: "u-ana" }],
  },
  esperas: [
    {
      conversation_id: "c1",
      channel_session_id: "canal",
      responsavel: null,
      nome: "Carlos Silva",
      display_name: null,
      chegou: "2026-12-29T16:30:00Z",
      textos: [{ tipo: "text", texto: "tem horário amanhã?" }],
    },
  ],
});
const rodar = (b: Banco, c = cfg, agora = AGORA, e: { settings: unknown; timezone: string | null } = empresa) =>
  avisarPendencias(adminFalso(b), c, e, "https://crm.exemplo", agora, () => 0);

beforeEach(() => {
  agendar.mockReset().mockResolvedValue("msg-1");
});

describe("avisarPendencias", () => {
  it("avisa quem responde pela conexão e registra o cliente avisado", async () => {
    const b = banco();
    expect(await rodar(b)).toEqual({ enviados: 1, falhas: 0 });
    const enviado = agendar.mock.calls[0]![1] as { texto: string; channelSessionId: string; assinadoPor: string };
    expect(enviado).toMatchObject({ channelSessionId: "canal", assinadoPor: "dono" });
    expect(enviado.texto).toContain("Carlos");
    expect(enviado.texto).not.toContain("horário amanhã");
    expect(b.tabelas.avisos_de_pendencia_clientes).toEqual([
      { organization_id: ORG, membro_id: "ana", conversation_id: "c1", desde: "2026-12-29T16:30:00.000Z" },
    ]);
  });

  it("não repete o aviso da mesma espera na rodada seguinte", async () => {
    const b = banco();
    await rodar(b);
    expect(await rodar(b, cfg, new Date(AGORA.getTime() + 40 * 60_000))).toEqual({ enviados: 0, falhas: 0 });
    expect(agendar).toHaveBeenCalledTimes(1);
  });

  it("outra rodada já reservou o mesmo aviso: não manda de novo", async () => {
    const b = { ...banco(), erroNoInsert: { code: "23505", message: "duplicate key" } };
    expect(await rodar(b)).toEqual({ enviados: 0, falhas: 0 });
    expect(agendar).not.toHaveBeenCalled();
  });

  it("se o envio falha, desfaz a reserva para tentar na próxima rodada", async () => {
    const b = banco();
    agendar.mockRejectedValueOnce(new Error("session_unavailable"));
    expect(await rodar(b)).toEqual({ enviados: 0, falhas: 1 });
    expect(b.tabelas.avisos_de_pendencia_envios).toEqual([]);
    expect(b.tabelas.avisos_de_pendencia_clientes ?? []).toEqual([]);
  });

  it("quem perdeu o acesso ao CRM não recebe, e a espera passa para o gestor", async () => {
    const b = banco();
    b.tabelas.user_organizations = [{ user_id: "u-gil" }];
    b.tabelas.equipe_avisos!.push({ id: "gil", nome: "Gil", telefone: "+5562981890002", user_id: "u-gil", gestor: true, recebe_pendencias: true });
    expect(await rodar(b)).toEqual({ enviados: 1, falhas: 0 });
    expect(agendar.mock.calls.map((c) => (c[1] as { membro: { id: string } }).membro.id)).toEqual(["gil"]);
  });

  it("não avisa sem horário comercial, fora do expediente, com a conexão caída ou sem quem receba", async () => {
    expect((await rodar(banco(), cfg, AGORA, { settings: {}, timezone: FUSO })).motivo).toBe("sem_horario");
    expect((await rodar(banco(), cfg, new Date("2026-12-29T10:00:00Z"))).motivo).toBe("fechado");
    expect((await rodar(banco(), { ...cfg, channel_session_id: null })).motivo).toBe("sem_conexao");
    expect((await rodar(banco(), { ...cfg, configurado_por: null })).motivo).toBe("sem_autor");
    const caida = banco();
    caida.tabelas.channel_sessions![0]!.status = "FAILED";
    expect((await rodar(caida)).motivo).toBe("conexao_fora_do_ar");
    const mesmoNumero = banco();
    mesmoNumero.tabelas.equipe_avisos![0]!.telefone = "+5562920025001";
    expect((await rodar(mesmoNumero)).motivo).toBe("ninguem_recebe");
    expect(agendar).not.toHaveBeenCalled();
  });
});
