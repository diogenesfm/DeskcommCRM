import { beforeEach, describe, expect, it, vi } from "vitest";

/** A Meta desliga (ou religa) o número: `account_update` vira estado do canal e aviso. */

const avisar = vi.fn(async (..._a: unknown[]) => undefined);
const fechar = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock("@/lib/channels/health", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  sincronizarSaudeDaConexao: (...a: unknown[]) => avisar(...a),
  resolverSaudeDaConexaoRemovida: (...a: unknown[]) => fechar(...a),
}));
vi.mock("@/lib/i18n/idioma-do-aviso", () => ({ idiomaDoAviso: async () => "pt-BR" }));

const query = vi.fn(async (_sql: string, [, , status, motivo, marca]: unknown[]) => {
  if (erroAoGravar) throw erroAoGravar;
  const { meta_desconexao: _m, ...resto } = canal.metadata as Record<string, unknown>;
  Object.assign(canal, {
    status,
    status_reason: motivo,
    metadata: marca ? { ...resto, meta_desconexao: JSON.parse(marca as string) } : resto,
  });
});
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ query: (s: string, p: unknown[]) => query(s, p) }),
}));

import { avisoDaConexao } from "@/lib/channels/health";
import { aplicarAccountUpdate } from "@/lib/channels/meta/desconexao";
import { fraseDaDesconexao, lerDesconexaoDaMeta } from "@/lib/channels/motivo-desconexao-da-meta";

let canal: Record<string, unknown>;
let erroAoGravar: Error | null;
const admin = {
  from: () => {
    const q: Record<string, unknown> = {};
    Object.assign(q, {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: structuredClone(canal), error: null }),
    });
    return q;
  },
} as never;
const sessao = { id: "c1", organizationId: "o1", wabaId: "w1" } as never;
const evento = (event: string, motivo: string | null = null, por: string | null = null, quando: number | null = null) =>
  ({ kind: "account_update", wabaId: "w1", event, motivo, por, quando }) as never;

beforeEach(() => {
  avisar.mockClear();
  fechar.mockClear();
  erroAoGravar = null;
  canal = {
    id: "c1",
    organization_id: "o1",
    status: "WORKING",
    status_reason: null,
    display_name: "Suporte",
    phone_number: "+5511999990000",
    metadata: { meta_coexistencia: true },
  };
});

describe("aplicarAccountUpdate", () => {
  it("PARTNER_REMOVED marca o canal, guarda o motivo e avisa", async () => {
    expect(await aplicarAccountUpdate(admin, sessao, evento("PARTNER_REMOVED", "PRIMARY_INACTIVITY", "SYSTEM"))).toBe("desconectado");
    expect(canal).toMatchObject({ status: "FAILED", status_reason: "desconectado_pela_meta" });
    expect(canal.metadata).toMatchObject({ meta_coexistencia: true });
    expect(lerDesconexaoDaMeta(canal.metadata)).toMatchObject({ motivo: "PRIMARY_INACTIVITY", por: "SYSTEM" });
    expect(avisar).toHaveBeenCalledTimes(1);
  });

  it("ACCOUNT_OFFBOARDED depois não apaga o motivo que já veio", async () => {
    await aplicarAccountUpdate(admin, sessao, evento("PARTNER_REMOVED", "CHANGE_NUMBER", "USER"));
    const antes = lerDesconexaoDaMeta(canal.metadata);
    await aplicarAccountUpdate(admin, sessao, evento("ACCOUNT_OFFBOARDED"));
    expect(lerDesconexaoDaMeta(canal.metadata)).toEqual(antes);
  });

  it("ACCOUNT_RECONNECTED tira a marca e fecha o aviso", async () => {
    await aplicarAccountUpdate(admin, sessao, evento("PARTNER_REMOVED", "CHANGE_NUMBER"));
    expect(await aplicarAccountUpdate(admin, sessao, evento("ACCOUNT_RECONNECTED"))).toBe("reconectado");
    expect(canal).toMatchObject({ status: "WORKING", status_reason: null, metadata: { meta_coexistencia: true } });
    expect(lerDesconexaoDaMeta(canal.metadata)).toBeNull();
    expect(fechar).toHaveBeenCalledTimes(1);
  });

  it("ACCOUNT_RECONNECTED sem marca não mexe no canal (pode estar caído por outro motivo)", async () => {
    canal.status = "FAILED";
    expect(await aplicarAccountUpdate(admin, sessao, evento("ACCOUNT_RECONNECTED"))).toBe("ignorado");
    expect(canal.status).toBe("FAILED");
  });

  it("aviso velho reentregue não derruba a conexão nova", async () => {
    canal.metadata = { meta_conectado_em: "2026-12-19T12:00:00.500Z" };
    const em = (iso: string) => evento("PARTNER_REMOVED", null, null, Date.parse(iso));
    expect(await aplicarAccountUpdate(admin, sessao, em("2026-12-19T11:00:00Z"))).toBe("ignorado");
    expect(canal.status).toBe("WORKING");
    expect(await aplicarAccountUpdate(admin, sessao, em("2026-12-19T12:00:00Z"))).toBe("desconectado");
  });

  it("outro evento da conta é ignorado", async () => {
    expect(await aplicarAccountUpdate(admin, sessao, evento("VERIFIED_ACCOUNT"))).toBe("ignorado");
    expect(canal.status).toBe("WORKING");
  });

  it("falha do banco não lança", async () => {
    erroAoGravar = new Error("x");
    expect(await aplicarAccountUpdate(admin, sessao, evento("PARTNER_REMOVED"))).toBe("falhou");
    expect(avisar).not.toHaveBeenCalled();
  });
});

it("o aviso da Central diz que foi a Meta", () => {
  const a = avisoDaConexao({ reachable: true, status: "FAILED", detail: "desconectado_pela_meta" }, "Suporte", "pt-BR");
  expect(a?.title).toBe('WhatsApp "Suporte" foi desconectado pela Meta');
});

it("motivo novo da Meta cai na frase genérica", () => {
  expect(fraseDaDesconexao("ALGO_NOVO")).toBe(fraseDaDesconexao(null));
});
