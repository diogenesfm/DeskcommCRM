import { describe, expect, it, vi } from "vitest";

import { dispatchWahaEvent } from "@/lib/waha/ingest";
import { ehTesteDoVigia, ehTextoDeTesteDoVigia } from "@/lib/waha/teste-do-vigia";

type Admin = Parameters<typeof dispatchWahaEvent>[0];

const TEXTO = "Teste automático do CRM · 14:05 · A1B2C3";
const SESSAO = {
  id: "cs-1",
  organization_id: "org-1",
  waha_session_name: "sessao-1",
  is_warmup_complete: true,
  warmup_started_at: null,
};

/** Conhece só `channel_sessions`; qualquer outra tabela denuncia que virou atendimento. */
function adminCom(numeros: string[], erro: string | null = null) {
  const tabelas: string[] = [];
  const buscados: string[][] = [];
  const admin = {
    from: (tabela: string) => {
      tabelas.push(tabela);
      if (tabela !== "channel_sessions") throw new Error(`tocou em ${tabela}`);
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        in: (_c: string, v: string[]) => {
          buscados.push(v);
          return q;
        },
        limit: async () =>
          erro
            ? { data: null, error: { message: erro } }
            : { data: numeros.filter((n) => buscados.at(-1)!.includes(n)).map((id) => ({ id })), error: null },
      };
      return q;
    },
    rpc: vi.fn(async () => {
      throw new Error("tocou em rpc");
    }),
  };
  return { admin: admin as unknown as Admin, tabelas };
}

const evento = (payload: Record<string, unknown>) => ({
  event: "message.any",
  session: "sessao-1",
  payload: { id: "false_1@lid_ABCDEF0123456789", body: TEXTO, hasMedia: false, ...payload },
});

describe("texto do teste do vigia", () => {
  it("só o formato exato", () => {
    expect(ehTextoDeTesteDoVigia(TEXTO)).toBe(true);
    expect(ehTextoDeTesteDoVigia("Teste automático do CRM")).toBe(false);
    expect(ehTextoDeTesteDoVigia(`${TEXTO} oi, tudo bem?`)).toBe(false);
    expect(ehTextoDeTesteDoVigia(null)).toBe(false);
  });
});

describe("ehTesteDoVigia", () => {
  it("acha o número com ou sem o nono dígito e com ou sem +", async () => {
    for (const gravado of ["556281234567", "+5562981234567"]) {
      const { admin } = adminCom([gravado]);
      expect(await ehTesteDoVigia(admin as never, TEXTO, "+556281234567")).toBe(true);
    }
  });

  it("cliente que copia o texto continua entrando", async () => {
    const { admin } = adminCom(["556281234567"]);
    expect(await ehTesteDoVigia(admin as never, TEXTO, "+556287654321")).toBe(false);
  });

  it("banco com erro ou remetente sem telefone: a mensagem entra", async () => {
    expect(await ehTesteDoVigia(adminCom([], "fora").admin as never, TEXTO, "+556281234567")).toBe(false);
    expect(await ehTesteDoVigia(adminCom([]).admin as never, TEXTO, null)).toBe(false);
  });

  it("mensagem comum não custa consulta", async () => {
    const { admin, tabelas } = adminCom([]);
    await ehTesteDoVigia(admin as never, "bom dia", "+556281234567");
    expect(tabelas).toEqual([]);
  });
});

describe("dispatchWahaEvent com o teste do vigia", () => {
  it("chegada por @lid não cria contato nem conversa", async () => {
    const { admin, tabelas } = adminCom(["556281234567"]);
    await dispatchWahaEvent(
      admin,
      SESSAO,
      evento({ fromMe: false, from: "99@lid", _data: { key: { remoteJidAlt: "556281234567@s.whatsapp.net" } } }),
      "r1",
    );
    expect(tabelas).toEqual(["channel_sessions"]);
  });

  it("o eco no número que enviou também não vira conversa", async () => {
    const { admin, tabelas } = adminCom(["556281234567"]);
    await dispatchWahaEvent(
      admin,
      SESSAO,
      evento({ id: "true_556281234567@c.us_ABCDEF0123456789", fromMe: true, from: "556281234567@c.us" }),
      "r1",
    );
    expect(tabelas).toEqual(["channel_sessions"]);
  });

  it("o mesmo texto vindo de cliente segue para o atendimento", async () => {
    const { admin, tabelas } = adminCom(["556281234567"]);
    await dispatchWahaEvent(admin, SESSAO, evento({ fromMe: false, from: "556287654321@c.us" }), "r1").catch(() => {});
    expect(tabelas.length).toBeGreaterThan(1);
  });
});
