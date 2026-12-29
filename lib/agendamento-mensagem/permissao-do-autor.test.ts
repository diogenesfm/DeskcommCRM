import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ numero: {} as unknown }));
vi.mock("@/lib/channels/numero-do-atendente", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  quadroDoNumero: vi.fn(async () => st.numero),
}));

import { autorPodeResponder, recusaParaAgendar } from "./permissao-do-autor";

const livre = { leitura: "ok", quadro: { roteamentoPorVendedor: false, atendenteRespondePelaSessao: true, atendenteTemNumero: false } };
const deOutro = { leitura: "ok", quadro: { roteamentoPorVendedor: true, atendenteRespondePelaSessao: false, atendenteTemNumero: true } };
const ag = { organization_id: "org-1", created_by_user_id: "eu", channel_session_id: "canal-1" };
const regra = (over = {}) => ({ user_id: "eu", sector_id: null, can_view: true, can_reply: true, ...over });

function banco(o: { papel?: string | null; privada?: boolean; regras?: unknown[]; setores?: string[]; erroEm?: string; podeResponder?: boolean }) {
  const linhas: Record<string, unknown> = {
    channel_sessions: { provider: "canal-x", is_private: o.privada ?? false },
    user_organizations: o.papel === null ? null : { role: o.papel ?? "agent" },
    channel_session_access: o.regras ?? [],
    attendant_sector_members: (o.setores ?? []).map((sector_id) => ({ sector_id })),
  };
  return {
    rpc: async () => ({ data: [{ can_reply: o.podeResponder ?? true }], error: null }),
    from: (tabela: string) => {
      const r = { data: linhas[tabela], error: o.erroEm === tabela ? { message: "x" } : null };
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        maybeSingle: async () => r,
        then: (ok: (v: unknown) => unknown) => Promise.resolve(r).then(ok),
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

beforeEach(() => {
  st.numero = livre;
});

describe("autorPodeResponder (cron): a mesma régua de fn_acesso_ao_canal", () => {
  it.each([
    ["conexão aberta, atendente", {}, true],
    ["fora da equipe", { papel: null }, false],
    ["só leitura", { papel: "viewer" }, false],
    ["restrita, sem convite", { regras: [regra({ user_id: "outra" })] }, false],
    ["restrita, convidado a responder", { regras: [regra()] }, true],
    ["⭐ restrita, só visualiza", { regras: [regra({ can_reply: false })] }, false],
    ["restrita, pelo setor", { regras: [regra({ user_id: null, sector_id: "s1" })], setores: ["s1"] }, true],
    ["restrita, setor de outros", { regras: [regra({ user_id: null, sector_id: "s1" })], setores: ["s2"] }, false],
    ["restrita, gestor", { papel: "manager", regras: [regra({ user_id: "outra" })] }, true],
    ["privada, gestor sem convite", { papel: "manager", privada: true }, false],
    ["privada, administrador", { papel: "admin", privada: true }, true],
  ])("%s", async (_nome, cenario, esperado) => {
    expect(await autorPodeResponder(banco(cenario), ag)).toBe(esperado);
  });

  it("número de outro atendente recusa, até de administrador", async () => {
    st.numero = deOutro;
    expect(await autorPodeResponder(banco({ papel: "admin" }), ag)).toBe(false);
  });

  it.each(["channel_sessions", "user_organizations", "channel_session_access", "attendant_sector_members"])(
    "falha ao ler %s lança, nunca libera",
    async (erroEm) => {
      await expect(autorPodeResponder(banco({ papel: "admin", erroEm }), ag)).rejects.toThrow();
    },
  );

  it("falha ao ler o número lança", async () => {
    st.numero = { leitura: "indisponivel" };
    await expect(autorPodeResponder(banco({}), ag)).rejects.toThrow();
  });
});

describe("recusaParaAgendar (tela)", () => {
  const recusa = (o = {}, canal: string | null = "canal-1") => recusaParaAgendar(banco(o), "org-1", "eu", canal);
  it("libera, recusa por permissão, por número e quando não dá para conferir", async () => {
    expect(await recusa()).toBeNull();
    expect(await recusa({ podeResponder: false })).toMatchObject({ status: 403 });
    expect(await recusa({}, null)).toMatchObject({ status: 403 });
    st.numero = deOutro;
    expect(await recusa()).toMatchObject({ status: 409 });
    st.numero = { leitura: "indisponivel" };
    expect(await recusa()).toMatchObject({ status: 503 });
  });
});
