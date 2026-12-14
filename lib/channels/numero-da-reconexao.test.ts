/**
 * Reconexão que confere o número (docs/specs/permissoes-por-cargo.md,
 * "Reconectar e adicionar canal").
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { audit } from "@/lib/audit";

import { conferirNumeroDaConexao, mesmoNumero } from "./numero-da-reconexao";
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
  const waha = (jid: string | null, falha = false) => ({
    getVerifiedSession: vi.fn(async () => {
      if (falha) throw new Error("fora do ar");
      return { status: "WORKING", me: jid ? { id: jid } : null };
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
