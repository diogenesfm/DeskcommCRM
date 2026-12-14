/**
 * Reconexão que confere o número (docs/specs/permissoes-por-cargo.md,
 * "Reconectar e adicionar canal").
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { audit } from "@/lib/audit";

import { conferirNumeroDaConexao, mesmoNumero, trocaLiberadaNaConexao } from "./numero-da-reconexao";
import { tratarNumeroDaReconexao } from "./numero-da-reconexao.handler";

describe("mesmoNumero", () => {
  it("mesmo_numero_com_e_sem_nono_digito", () => {
    expect(mesmoNumero("5511999990000", "5511999990000")).toBe("mesmo");
    expect(mesmoNumero("+55 (11) 99999-0000", "5511999990000@c.us")).toBe("mesmo");
    expect(mesmoNumero("551199990000", "5511999990000")).toBe("mesmo");
    expect(mesmoNumero("5511999990000", "551199990000")).toBe("mesmo");
  });

  it("numero_diferente", () => {
    expect(mesmoNumero("5511999990000", "5511988887777")).toBe("diferente");
    expect(mesmoNumero("5511999990000", "5521999990000")).toBe("diferente");
  });

  it("sem_numero_gravado_e_sem_referencia", () => {
    expect(mesmoNumero(null, "5511999990000")).toBe("sem_referencia");
    expect(mesmoNumero("", "5511999990000")).toBe("sem_referencia");
    expect(mesmoNumero("5511999990000", null)).toBe("sem_referencia");
  });
});

type Linha = Record<string, unknown>;

function fakeAdmin(canal: Linha | null) {
  const atualizacoes: Linha[] = [];
  const admin = {
    from: () => {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: canal, error: null }),
        update: (corpo: Linha) => {
          atualizacoes.push(corpo);
          return q;
        },
        then: (ok: (r: unknown) => unknown) => ok({ data: null, error: null }),
      };
      return q;
    },
  };
  return { admin: admin as never, atualizacoes };
}

const evento = (de: string, para: string) => ({
  id: "ev-1",
  organization_id: "org-1",
  event_type: "channel_session.status_changed",
  payload: { channel_session_id: "canal-1", from_status: de, to_status: para },
}) as never;

const CANAL = { id: "canal-1", provider: "waha", waha_session_name: "org_x_1", phone_number: "5511999990000" };

describe("tratarNumeroDaReconexao", () => {
  const logout = vi.fn(async () => undefined);
  const waha = (jid: string | null, falha = false, status = "WORKING") => ({
    getVerifiedSession: vi.fn(async () => {
      if (falha) throw new Error("fora do ar");
      return { status, me: jid ? { id: jid } : null };
    }),
    logoutSession: logout,
  });

  beforeEach(() => vi.clearAllMocks());

  it("diferente_faz_logout_e_marca_o_erro", async () => {
    const { admin, atualizacoes } = fakeAdmin(CANAL);
    const r = await tratarNumeroDaReconexao(evento("SCAN_QR_CODE", "WORKING"), { admin, waha: waha("5511988887777@c.us") as never });
    expect(r.status).toBe("ok");
    expect(logout).toHaveBeenCalledWith("org_x_1");
    expect(atualizacoes).toContainEqual(expect.objectContaining({ status: "STOPPED", status_reason: "numero_diferente" }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.reconnect_refused_other_number" }));
  });

  it("sessao_fora_do_ar_com_me_antigo_nao_e_julgada", async () => {
    // O transporte serve o me do último pareamento com a sessão caída (numero-observado.ts).
    const { admin, atualizacoes } = fakeAdmin(CANAL);
    for (const status of ["FAILED", "STOPPED", "SCAN_QR_CODE", "STARTING"]) {
      await tratarNumeroDaReconexao(evento("SCAN_QR_CODE", "WORKING"), { admin, waha: waha("5511988887777@c.us", false, status) as never });
    }
    expect(logout).not.toHaveBeenCalled();
    expect(atualizacoes).toEqual([]);
  });

  it("conferencia_da_fila_so_julga_sessao_funcionando", async () => {
    const { admin } = fakeAdmin(CANAL);
    expect(await conferirNumeroDaConexao(admin, waha("5511988887777@c.us", false, "FAILED") as never, "org", "canal-1")).toBe("sem_referencia");
    expect(await conferirNumeroDaConexao(admin, waha("5511988887777@c.us") as never, "org", "canal-1")).toBe("diferente");
  });

  it("troca_liberada_por_quem_adiciona_canal_aceita_outro_numero", async () => {
    const futuro = new Date(Date.now() + 60_000).toISOString();
    const { admin, atualizacoes } = fakeAdmin({ ...CANAL, troca_de_numero_liberada_ate: futuro });
    const r = await tratarNumeroDaReconexao(evento("SCAN_QR_CODE", "WORKING"), { admin, waha: waha("5511988887777@c.us") as never });
    expect(r.status).toBe("ok");
    expect(logout).not.toHaveBeenCalled();
    expect(atualizacoes).toEqual([]);
    expect(await conferirNumeroDaConexao(admin, waha("5511988887777@c.us") as never, "org", "canal-1")).toBe("sem_referencia");
  });

  it("troca_liberada_na_conexao_le_a_janela_e_fecha_no_erro", async () => {
    const futuro = new Date(Date.now() + 60_000).toISOString();
    expect(await trocaLiberadaNaConexao(fakeAdmin({ ...CANAL, troca_de_numero_liberada_ate: futuro }).admin, "org", "canal-1")).toBe(true);
    expect(await trocaLiberadaNaConexao(fakeAdmin(CANAL).admin, "org", "canal-1")).toBe(false);
    const quebrado = { from: () => { throw new Error("fora do ar"); } } as never;
    expect(await trocaLiberadaNaConexao(quebrado, "org", "canal-1")).toBe(false);
  });

  it("troca_vencida_volta_a_recusar", async () => {
    const passado = new Date(Date.now() - 60_000).toISOString();
    const { admin } = fakeAdmin({ ...CANAL, troca_de_numero_liberada_ate: passado });
    await tratarNumeroDaReconexao(evento("SCAN_QR_CODE", "WORKING"), { admin, waha: waha("5511988887777@c.us") as never });
    expect(logout).toHaveBeenCalled();
  });

  it("mesmo_numero_nao_faz_nada", async () => {
    const { admin, atualizacoes } = fakeAdmin(CANAL);
    const r = await tratarNumeroDaReconexao(evento("SCAN_QR_CODE", "WORKING"), { admin, waha: waha("551199990000@c.us") as never });
    expect(r.status).toBe("ok");
    expect(logout).not.toHaveBeenCalled();
    expect(atualizacoes).toEqual([]);
  });

  it("sem_referencia_nao_faz_nada", async () => {
    const { admin } = fakeAdmin({ ...CANAL, phone_number: null });
    const r = await tratarNumeroDaReconexao(evento("SCAN_QR_CODE", "WORKING"), { admin, waha: waha("5511988887777@c.us") as never });
    expect(r.status).toBe("skipped");
    expect(logout).not.toHaveBeenCalled();
  });

  it("erro_ao_ler_o_waha_pede_retry", async () => {
    const { admin } = fakeAdmin(CANAL);
    const r = await tratarNumeroDaReconexao(evento("SCAN_QR_CODE", "WORKING"), { admin, waha: waha(null, true) as never });
    expect(r.status).toBe("retry");
  });

  it("evento_que_nao_e_volta_da_conexao_e_ignorado", async () => {
    const { admin } = fakeAdmin(CANAL);
    const r = await tratarNumeroDaReconexao(evento("WORKING", "STOPPED"), { admin, waha: waha("5511988887777@c.us") as never });
    expect(r.status).toBe("skipped");
  });
});

describe("conferirNumeroDaConexao", () => {
  it("sem_servico_do_whatsapp_nao_bloqueia", async () => {
    const { admin } = fakeAdmin(CANAL);
    expect(await conferirNumeroDaConexao(admin, null, "org-1", "canal-1")).toBe("sem_referencia");
  });
});
