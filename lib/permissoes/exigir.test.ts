/**
 * `exigirAcao`: a checagem das rotas de canal (docs/specs/permissoes-por-cargo.md,
 * "Reconectar e adicionar canal").
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  cargo: "agent" as string,
  pessoa: {} as Record<string, string>,
  cargoPadrao: {} as Record<string, string>,
  naoMembro: false,
  falhaAoLer: false,
  canal: { phone_number: "5511999990000" } as { phone_number: string | null } | null,
  podeVer: true,
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: "org-1", role: estado.cargo },
  })),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
const liberacoes = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q = {
        update: (v: Record<string, unknown>) => {
          liberacoes.push(v);
          return q;
        },
        eq: () => q,
        then: (ok: (x: unknown) => void) => ok({ error: null }),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    rpc: async (nome: string) => {
      if (nome === "fn_minhas_permissoes") {
        if (estado.falhaAoLer) return { data: null, error: { message: "fora do ar" } };
        if (estado.naoMembro) return { data: null, error: null };
        return { data: { cargo: estado.cargo, cargo_padrao: estado.cargoPadrao, pessoa: estado.pessoa }, error: null };
      }
      if (nome === "fn_acesso_ao_canal") return { data: [{ can_view: estado.podeVer }], error: null };
      throw new Error(`rpc inesperada: ${nome}`);
    },
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: estado.canal, error: null }),
      };
      return q;
    },
  })),
}));

import { audit } from "@/lib/audit";

import { exigirAcao, liberarTrocaDeNumero } from "./exigir";

const CANAL = "0b6f3c1e-2a4d-4e8f-9c1a-3d5e7f9a1b2c";
const status = async (r: Awaited<ReturnType<typeof exigirAcao>>) => (r.ok ? 200 : r.response.status);

beforeEach(() => {
  vi.clearAllMocks();
  liberacoes.length = 0;
  Object.assign(estado, {
    cargo: "agent",
    pessoa: {},
    cargoPadrao: {},
    naoMembro: false,
    falhaAoLer: false,
    canal: { phone_number: "5511999990000" },
    podeVer: true,
  });
});

describe("exigirAcao", () => {
  it("atendente_reconecta_conexao_que_ve", async () => {
    expect(await status(await exigirAcao("canais.reconectar", { canalId: CANAL }))).toBe(200);
  });

  it("atendente_nao_reconecta_conexao_privada_sem_convite_404", async () => {
    estado.podeVer = false;
    expect(await status(await exigirAcao("canais.reconectar", { canalId: CANAL }))).toBe(404);
  });

  it("canal_de_outra_empresa_ou_inexistente_404", async () => {
    estado.canal = null;
    expect(await status(await exigirAcao("canais.reconectar", { canalId: CANAL }))).toBe(404);
  });

  it("somente_leitura_reconecta", async () => {
    estado.cargo = "viewer";
    expect(await status(await exigirAcao("canais.reconectar", { canalId: CANAL }))).toBe(200);
  });

  it("atendente_nao_cria_conexao_403", async () => {
    const r = await exigirAcao("canais.adicionar", {});
    expect(await status(r)).toBe(403);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "authz.denied" }));
  });

  it("gerente_cria_conexao", async () => {
    estado.cargo = "manager";
    expect(await status(await exigirAcao("canais.adicionar", {}))).toBe(200);
  });

  it("excecao_tira_reconectar_de_uma_pessoa", async () => {
    estado.pessoa = { "canais.reconectar": "nenhum" };
    expect(await status(await exigirAcao("canais.reconectar", { canalId: CANAL }))).toBe(403);
  });

  it("conexao_sem_numero_gravado_exige_adicionar_canal", async () => {
    estado.canal = { phone_number: null };
    const r = await exigirAcao("canais.reconectar", { canalId: CANAL });
    expect(await status(r)).toBe(403);
    if (!r.ok) expect(await r.response.json()).toMatchObject({ error: { code: "exige_adicionar_canal" } });
    estado.cargo = "manager";
    expect(await status(await exigirAcao("canais.reconectar", { canalId: CANAL }))).toBe(200);
  });

  it("administrador_sempre_passa_e_nao_consulta_o_acesso_ao_canal", async () => {
    estado.cargo = "admin";
    estado.podeVer = false;
    estado.canal = { phone_number: null };
    expect(await status(await exigirAcao("canais.adicionar", {}))).toBe(200);
    expect(await status(await exigirAcao("canais.reconectar", { canalId: CANAL }))).toBe(200);
  });

  it("falha_ao_ler_a_grade_fecha_com_503", async () => {
    estado.falhaAoLer = true;
    expect(await status(await exigirAcao("canais.reconectar", { canalId: CANAL }))).toBe(503);
  });
});

describe("troca de aparelho (revisão I3)", () => {
  it("conferir_nao_grava_nada", async () => {
    estado.cargo = "admin";
    await exigirAcao("canais.reconectar", { canalId: CANAL });
    expect(liberacoes).toEqual([]);
  });

  it("quem_adiciona_canal_libera_a_troca_de_numero", async () => {
    estado.cargo = "manager";
    await liberarTrocaDeNumero("org-1", CANAL);
    expect(liberacoes).toEqual([{ troca_de_numero_liberada_ate: expect.any(String) }]);
    const ate = Date.parse(String(liberacoes[0]?.troca_de_numero_liberada_ate));
    expect(ate - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(ate - Date.now()).toBeLessThanOrEqual(15 * 60_000);
  });

  it("administrador_tambem_libera", async () => {
    estado.cargo = "admin";
    await liberarTrocaDeNumero("org-1", CANAL);
    expect(liberacoes).toHaveLength(1);
  });

  it("atendente_e_gerente_sem_adicionar_nao_liberam", async () => {
    await liberarTrocaDeNumero("org-1", CANAL);
    estado.cargo = "manager";
    estado.pessoa = { "canais.adicionar": "nenhum" };
    await liberarTrocaDeNumero("org-1", CANAL);
    expect(liberacoes).toEqual([]);
  });

  it("falha_ao_ler_mantem_a_trava", async () => {
    estado.falhaAoLer = true;
    await liberarTrocaDeNumero("org-1", CANAL);
    expect(liberacoes).toEqual([]);
  });
});
