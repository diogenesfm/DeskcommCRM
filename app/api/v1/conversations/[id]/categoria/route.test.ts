import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

/**
 * MARCAR A CATEGORIA PELA CONVERSA (docs/specs/categorias-de-contato.md).
 *
 * Qualquer atendente que VÊ a conversa marca o CONTATO dela (decisão do dono).
 * A leitura é pela sessão (a RLS decide quem vê); a escrita, pelo admin, com o
 * filtro de organização explícito. Toda troca vai para a auditoria.
 *
 * ─── SABOTAGEM (linha para reverter: `route.ts`) ────────────────────────────
 * - Trocar `requireRole("agent")` por "manager": cai "atendente marca spam".
 * - Gravar sem `.eq("organization_id", …)`: cai "a escrita leva a organização".
 * - Tirar a auditoria: cai "atendente marca spam".
 */

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSA = "22222222-2222-4222-8222-222222222222";
const CONTATO = "33333333-3333-4333-8333-333333333333";

let conversaVisivel: { id: string; contact_id: string; contacts: { contact_type: string } } | null;
let escritas: Array<{ tabela: string; mudanca: Record<string, unknown>; filtros: Record<string, unknown> }>;

function clienteDaSessao() {
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({ data: conversaVisivel, error: null }),
  };
  return { from: () => q };
}

function clienteAdmin() {
  return {
    from: (tabela: string) => {
      const registro = { tabela, mudanca: {} as Record<string, unknown>, filtros: {} as Record<string, unknown> };
      const q = {
        update: (mudanca: Record<string, unknown>) => {
          registro.mudanca = mudanca;
          escritas.push(registro);
          return q;
        },
        eq: (coluna: string, valor: unknown) => {
          registro.filtros[coluna] = valor;
          return q;
        },
        then: (resolve: (v: { error: null }) => unknown) => resolve({ error: null }),
      };
      return q;
    },
  };
}

const enviar = (corpo: unknown) =>
  POST(
    new NextRequest(`http://localhost/api/v1/conversations/${CONVERSA}/categoria`, {
      method: "POST",
      body: JSON.stringify(corpo),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: CONVERSA }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  escritas = [];
  conversaVisivel = { id: CONVERSA, contact_id: CONTATO, contacts: { contact_type: "cliente" } };
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "agent" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createClient).mockResolvedValue(
    clienteDaSessao() as unknown as Awaited<ReturnType<typeof createClient>>,
  );
  vi.mocked(createAdminClient).mockReturnValue(
    clienteAdmin() as unknown as ReturnType<typeof createAdminClient>,
  );
  vi.mocked(audit).mockResolvedValue(undefined);
});

describe("POST /conversations/:id/categoria", () => {
  it("atendente marca spam: grava no contato e audita antes e depois", async () => {
    const resposta = await enviar({ categoria: "spam" });
    expect(resposta.status).toBe(200);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("agent");
    expect(escritas).toEqual([
      {
        tabela: "contacts",
        mudanca: { contact_type: "spam" },
        filtros: { id: CONTATO, organization_id: ORG },
      },
    ]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "contact.category_changed",
        organizationId: ORG,
        resourceType: "contact",
        resourceId: CONTATO,
        metadata: { old_contact_type: "cliente", new_contact_type: "spam", conversation_id: CONVERSA },
      }),
    );
    const corpo = (await resposta.json()) as { data: { contact_id: string; categoria: string } };
    expect(corpo.data).toEqual({ contact_id: CONTATO, categoria: "spam" });
  });

  it("a mesma categoria não grava nem audita", async () => {
    conversaVisivel = { id: CONVERSA, contact_id: CONTATO, contacts: { contact_type: "spam" } };
    const resposta = await enviar({ categoria: "spam" });
    expect(resposta.status).toBe(200);
    expect(escritas).toEqual([]);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("categoria fora da lista é recusada", async () => {
    const resposta = await enviar({ categoria: "transportadora" });
    expect(resposta.status).toBe(422);
    expect(escritas).toEqual([]);
  });

  it("conversa que a pessoa não vê (outra organização, RLS) é 404", async () => {
    conversaVisivel = null;
    const resposta = await enviar({ categoria: "equipe" });
    expect(resposta.status).toBe(404);
    expect(escritas).toEqual([]);
  });
});
