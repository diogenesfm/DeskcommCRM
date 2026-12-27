import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels/capabilities";
import { createAdminClient } from "@/lib/supabase/admin";

import { GET, PUT } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/users/nome-do-atendente", () => ({ nomesDosAtendentesCom: async () => new Map() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const EU = "11111111-1111-4111-8111-111111111111";
const ANA = "33333333-3333-4333-8333-333333333333";
const CANAL = "44444444-4444-4444-8444-444444444444";
const DE_FORA = "55555555-5555-4555-8555-555555555555";
const expediente = { abre: "09:00", fecha: "18:00" };

type Linha = Record<string, unknown>;
let tabelas: Record<string, Linha[]>;
let escritas: { tabela: string; op: string; dados: unknown }[];

function adminFalso() {
  return {
    from: (tabela: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "in", "order", "limit"]) q[m] = () => q;
      for (const op of ["insert", "update", "upsert", "delete"]) q[op] = (dados: unknown) => (escritas.push({ tabela, op, dados }), q);
      const linhas = () => tabelas[tabela] ?? [];
      q.single = q.maybeSingle = async () => ({ data: linhas()[0] ?? null, error: null });
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: linhas(), error: null }).then(ok);
      return q;
    },
  };
}

const corpo = (extra: Linha = {}, membro: Linha = {}) => ({
  ativo: true,
  channel_session_id: CANAL,
  sem_resposta: true,
  abertura: true,
  resumo_do_gestor: false,
  membros: [{ id: ANA, user_id: EU, gestor: false, recebe_pendencias: true, conexoes: [CANAL], ...membro }],
  ...extra,
});
const put = (dados: unknown) =>
  PUT(new NextRequest("http://x/api/v1/avisos-de-pendencia", { method: "PUT", body: JSON.stringify(dados), headers: { "Content-Type": "application/json" } }));
const motivo = async (r: Response) => ((await r.json()) as { error: { details?: { motivo?: string } } }).error.details?.motivo;

beforeEach(() => {
  escritas = [];
  tabelas = {
    channel_sessions: [{ id: CANAL, provider: DEFAULT_CHANNEL_PROVIDER, status: "WORKING", display_name: "Anywhere", phone_number: "+5562920025001", metadata: {} }],
    user_organizations: [{ user_id: EU }],
    equipe_avisos: [{ id: ANA, nome: "Ana", telefone: "+5562981890001", user_id: null, gestor: false, recebe_pendencias: false }],
    equipe_conexoes: [],
    organizations: [{ settings: { horario_comercial: { dias: [null, expediente, expediente, expediente, expediente, expediente, null], fecha_em_feriado: true, meta_minutos: 15 } } }],
  };
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: EU }, org: { orgId: ORG } } as never);
  vi.mocked(createAdminClient).mockReturnValue(adminFalso() as never);
});

describe("GET /api/v1/avisos-de-pendencia", () => {
  it("sem configuração gravada, vem desligado, com as conexões que podem enviar", async () => {
    const r = await GET();
    expect(r.status).toBe(200);
    const { data } = (await r.json()) as { data: { config: Linha; canais: Linha[]; meta_minutos: number } };
    expect(data.config).toMatchObject({ ativo: false, channel_session_id: null });
    expect(data.canais).toEqual([{ id: CANAL, nome: "Anywhere", telefone: "+5562920025001", conectada: true, envia: true }]);
    expect(data.meta_minutos).toBe(15);
  });

  it("quem não é admin não lê nem grava", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 403 }) } as never);
    expect((await GET()).status).toBe(403);
    expect((await put(corpo())).status).toBe(403);
    expect(escritas).toEqual([]);
  });
});

describe("PUT /api/v1/avisos-de-pendencia", () => {
  it("grava a configuração, o papel da pessoa e as conexões dela", async () => {
    expect((await put(corpo())).status).toBe(200);
    expect(escritas).toContainEqual({ tabela: "equipe_conexoes", op: "insert", dados: [{ organization_id: ORG, membro_id: ANA, channel_session_id: CANAL }] });
    const config = escritas.find((e) => e.tabela === "avisos_de_pendencia_config")!.dados as Linha;
    expect(config).toMatchObject({ organization_id: ORG, ativo: true, configurado_por: EU });
    expect(config.ligado_em).toEqual(expect.any(String));
  });

  it("salvar de novo não muda a data em que foi ligado; desligar apaga", async () => {
    tabelas.avisos_de_pendencia_config = [{ ativo: true, ligado_em: "2026-12-20T12:00:00Z" }];
    await put(corpo());
    await put(corpo({ ativo: false }));
    const datas = escritas.filter((e) => e.tabela === "avisos_de_pendencia_config").map((e) => (e.dados as Linha).ligado_em);
    expect(datas).toEqual(["2026-12-20T12:00:00Z", null]);
  });

  it.each([
    ["conexão de fora", corpo({ channel_session_id: DE_FORA }), "conexao_invalida"],
    ["ligado sem conexão", corpo({ channel_session_id: null }), "sem_conexao"],
    ["pessoa de fora", corpo({}, { id: DE_FORA }), "membro_inativo"],
    ["usuário de fora", corpo({}, { user_id: DE_FORA }), "usuario_invalido"],
    ["conexão da pessoa de fora", corpo({}, { conexoes: [DE_FORA] }), "conexao_invalida"],
    ["corpo quebrado", { ativo: "sim" }, "corpo_invalido"],
  ])("recusa %s sem gravar nada", async (_nome, dados, esperado) => {
    const r = await put(dados);
    expect(r.status).toBe(422);
    expect(await motivo(r)).toBe(esperado);
    expect(escritas).toEqual([]);
  });

  it("recusa ligar sem horário comercial e quem usa o número que envia", async () => {
    tabelas.equipe_avisos![0]!.telefone = "+5562920025001";
    expect(await motivo(await put(corpo()))).toBe("mesmo_numero");
    tabelas.organizations = [{ settings: {} }];
    expect(await motivo(await put(corpo()))).toBe("sem_horario");
    expect(escritas).toEqual([]);
  });
});
