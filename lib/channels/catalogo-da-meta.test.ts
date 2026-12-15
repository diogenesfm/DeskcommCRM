import { describe, expect, it } from "vitest";

import { graphBaseUrl } from "@/lib/channels/meta/graph-base";

import { buscarCatalogoDaMeta, precoDaMeta, registroDoItem } from "./catalogo-da-meta";

describe("precoDaMeta", () => {
  it("tira moeda e espaço, mantém os separadores", () => {
    expect(precoDaMeta("R$ 1.234,56")).toBe("1.234,56");
    expect(precoDaMeta("120.00 BRL")).toBe("120.00");
    expect(precoDaMeta(59.9)).toBe("59.90");
    expect(precoDaMeta("grátis")).toBeNull();
  });
});

describe("registroDoItem", () => {
  it("traduz o item da Meta para o registro do feed", () => {
    expect(
      registroDoItem({
        id: "999",
        retailer_id: "SKU-1",
        name: " Kit ",
        description: "Descrição",
        price: "R$ 10,00",
        image_url: "https://cdn/1.jpg",
        additional_image_urls: ["https://cdn/2.jpg", "http://inseguro/3.jpg"],
        inventory: 4,
      }),
    ).toEqual({
      id_externo: "SKU-1",
      nome: "Kit",
      descricao: "Descrição",
      preco: "10,00",
      fotos: ["https://cdn/1.jpg", "https://cdn/2.jpg"],
      quantidade: 4,
    });
  });

  it("sem nome não vira produto", () => {
    expect(registroDoItem({ id: "1" })).toBeNull();
  });
});

function respostas(...corpos: Array<{ status?: number; json: unknown }>) {
  const pedidos: Array<{ url: string; auth: string | null }> = [];
  const f = (async (url: string, init: RequestInit) => {
    pedidos.push({ url, auth: new Headers(init.headers).get("authorization") });
    const r = corpos.shift()!;
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { f, pedidos };
}

describe("buscarCatalogoDaMeta", () => {
  it("pagina, manda o token no cabeçalho e nunca na URL", async () => {
    const { f, pedidos } = respostas(
      { json: { data: [{ id: "1", name: "A", price: "R$ 1,00" }], paging: { next: `${graphBaseUrl()}/123456/products?after=x` } } },
      { json: { data: [{ id: "2", name: "B", price: "R$ 2,00" }] } },
    );
    const r = await buscarCatalogoDaMeta("123456", "TOKEN-SECRETO-123456789", { fetch: f });
    expect(r.ok).toBe(true);
    if (r.ok) expect(JSON.parse(r.texto)).toHaveLength(2);
    expect(pedidos).toHaveLength(2);
    for (const p of pedidos) {
      expect(p.url).not.toContain("TOKEN");
      expect(p.auth).toBe("Bearer TOKEN-SECRETO-123456789");
    }
  });

  it("não segue página fora da Graph API", async () => {
    const { f } = respostas({ json: { data: [{ id: "1", name: "A" }], paging: { next: "https://evil.example/x" } } });
    const r = await buscarCatalogoDaMeta("123456", "TOKEN-SECRETO-123456789", { fetch: f });
    expect(r.ok).toBe(false);
  });

  it("catálogo vazio é recusa (feed vazio desativaria tudo)", async () => {
    const { f } = respostas({ json: { data: [] } });
    const r = await buscarCatalogoDaMeta("123456", "TOKEN-SECRETO-123456789", { fetch: f });
    expect(r).toEqual({ ok: false, motivo: "o catálogo da Meta veio vazio" });
  });

  it("token recusado tem mensagem própria", async () => {
    const { f } = respostas({ status: 400, json: { error: { message: "x", code: 190 } } });
    const r = await buscarCatalogoDaMeta("123456", "TOKEN-SECRETO-123456789", { fetch: f });
    expect(r).toEqual({ ok: false, motivo: "a Meta recusou o token (inválido ou expirado)" });
  });

  it("ID com letras nem sai para a rede", async () => {
    const { f, pedidos } = respostas();
    const r = await buscarCatalogoDaMeta("abc", "TOKEN-SECRETO-123456789", { fetch: f });
    expect(r.ok).toBe(false);
    expect(pedidos).toHaveLength(0);
  });
});
