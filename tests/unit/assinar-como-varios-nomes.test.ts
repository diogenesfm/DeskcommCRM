/**
 * "Assinar como…" com vários nomes, duração e quem pode (dez/2026):
 * `/api/v1/conversations/[id]/assinatura-temporaria`.
 *
 * Prova que a conversa só oferece a troca a quem a organização autorizou, que o
 * nome pedido precisa ser um dos cadastrados (gravado na forma cadastrada), que
 * a duração escolhida vira o `expira_em`, e que, sem nome, só a escolha única vale.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser, Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const EU = "22222222-2222-4222-8222-222222222222";
const CONVERSA = "33333333-3333-4333-8333-333333333333";

const estado: { settings: Record<string, unknown>; inseridas: Array<Record<string, unknown>> } = {
  settings: {},
  inseridas: [],
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: { id: CONVERSA }, error: null }),
      };
      return q;
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      if (tabela === "organizations") {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({ data: { settings: estado.settings }, error: null }),
        };
        return q;
      }
      // assinaturas_temporarias: encerrar (update) e começar (insert).
      const q: Record<string, unknown> = {};
      Object.assign(q, {
        update: () => q,
        eq: () => q,
        is: () => q,
        gt: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
        select: () => Object.assign(Promise.resolve({ data: [], error: null }), q, { single: q.single }),
        insert: (linha: Record<string, unknown>) => {
          estado.inseridas.push(linha);
          return {
            select: () => ({
              single: async () => ({ data: { id: "a1", ...linha }, error: null }),
            }),
          };
        },
      });
      return q;
    },
  }),
}));

const { GET, POST } = await import("@/app/api/v1/conversations/[id]/assinatura-temporaria/route");

function sessao(role: Role, id = EU) {
  const user = { id, email: "a@example.com", full_name: null, avatar_url: null, is_platform_admin: false, idioma: "pt-BR" } as unknown as AuthUser;
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user, org: { orgId: ORG, name: "Org", role } } as never);
}

const ctx = { params: Promise.resolve({ id: CONVERSA }) };
const post = (corpo: unknown) =>
  POST(
    new NextRequest(`http://localhost/api/v1/conversations/${CONVERSA}/assinatura-temporaria`, {
      method: "POST",
      body: JSON.stringify(corpo),
      headers: { "content-type": "application/json" },
    }),
    ctx,
  );

beforeEach(() => {
  estado.inseridas = [];
  estado.settings = {
    assinatura_mensagens: {
      humanos: true,
      nomes_alternativos: ["Recepção", "Dra. Ana"],
      duracao_min: 240,
      quem_troca: "gerentes",
    },
  };
});

describe("Assinar como… com vários nomes", () => {
  it("⭐ o gerente troca para o nome pedido, gravado como cadastrado, pela duração escolhida", async () => {
    sessao("manager");
    const antes = Date.now();
    const res = await post({ nome: "dra. ana" });
    expect(res.status).toBe(200);
    expect(estado.inseridas).toHaveLength(1);
    expect(estado.inseridas[0]!.nome).toBe("Dra. Ana");
    const dura = Date.parse(String(estado.inseridas[0]!.expira_em)) - Date.parse(String(estado.inseridas[0]!.inicio));
    expect(dura).toBe(240 * 60_000);
    expect(Date.parse(String(estado.inseridas[0]!.inicio))).toBeGreaterThanOrEqual(antes - 1000);
  });

  it("quem não está autorizado não troca, e o GET não lhe oferece os nomes", async () => {
    sessao("agent");
    expect((await post({ nome: "Recepção" })).status).toBe(403);
    expect(estado.inseridas).toHaveLength(0);
    const corpo = await (await GET(new NextRequest("http://localhost/x"), ctx)).json();
    expect(corpo.data).toMatchObject({ disponivel: false, nomes_alternativos: [] });
  });

  it("o GET de quem pode traz a lista e a duração", async () => {
    sessao("admin");
    const corpo = await (await GET(new NextRequest("http://localhost/x"), ctx)).json();
    expect(corpo.data).toMatchObject({ disponivel: true, nomes_alternativos: ["Recepção", "Dra. Ana"], duracao_min: 240 });
  });

  it("nome fora da lista é recusado; sem nome, só vale com um nome único", async () => {
    sessao("admin");
    expect((await post({ nome: "Outro Nome" })).status).toBe(422);
    expect((await post({})).status).toBe(422);
    estado.settings = { assinatura_mensagens: { humanos: true, nome_alternativo: "Diógenes Fidel" } };
    expect((await post({})).status).toBe(200);
    expect(estado.inseridas[0]!.nome).toBe("Diógenes Fidel");
  });

  it("escolhidos: só a pessoa da lista (e o admin)", async () => {
    estado.settings = {
      assinatura_mensagens: { humanos: true, nomes_alternativos: ["Recepção"], quem_troca: "escolhidos", usuarios_que_trocam: [EU] },
    };
    sessao("agent");
    expect((await post({ nome: "Recepção" })).status).toBe(200);
    sessao("manager", "44444444-4444-4444-8444-444444444444");
    expect((await post({ nome: "Recepção" })).status).toBe(403);
  });
});
