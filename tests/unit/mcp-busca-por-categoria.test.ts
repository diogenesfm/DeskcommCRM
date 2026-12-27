import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/api/v1/contacts/_handler", () => ({ getContactHandler: vi.fn(), listContactsHandler: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { listContactsHandler } from "@/app/api/v1/contacts/_handler";
import { crmSearchContacts } from "@/lib/mcp/tools/contacts";

const contexto = { organizationId: "org-1", supabase: {}, actor: {}, requestId: "r" } as never;

describe("crm_search_contacts por categoria", () => {
  beforeEach(() => {
    vi.mocked(listContactsHandler).mockReset();
    vi.mocked(listContactsHandler).mockResolvedValue({
      contacts: [{ id: "c1", name: "Distribuidora", contact_type: "fornecedor", tags: null }],
      cursor: "prox",
      has_more: true,
    } as never);
  });

  it("lista a categoria sem termo de busca, com paginação e a categoria na resposta", async () => {
    const r = await crmSearchContacts.handler({ category: "fornecedor", limit: 50 } as never, contexto);
    expect(vi.mocked(listContactsHandler).mock.calls[0]?.[1]).toMatchObject({ organization_id: "org-1" });
    expect(vi.mocked(listContactsHandler).mock.calls[0]?.[2]).toMatchObject({ categoria: "fornecedor", limit: 50 });
    expect(r).toMatchObject({ contacts: [{ id: "c1", category: "fornecedor" }], cursor: "prox", has_more: true });
  });

  it("sem termo e sem categoria não varre a base", async () => {
    expect(await crmSearchContacts.handler({ limit: 10 } as never, contexto)).toMatchObject({ erro: "busca_vazia" });
    expect(listContactsHandler).not.toHaveBeenCalled();
  });
});
