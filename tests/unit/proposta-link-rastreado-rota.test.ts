import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  admin: vi.fn(),
  rate: vi.fn(),
  abrir: vi.fn(),
  capacidades: vi.fn(),
  download: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: m.admin }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: m.rate }));
vi.mock("@/lib/propostas/abertura-da-proposta", () => ({ abrirProposta: m.abrir }));
vi.mock("@/lib/organizacao/capacidades", () => ({ capacidadesDaOrganizacao: m.capacidades }));
vi.mock("@/lib/i18n/idioma-do-aviso", () => ({ idiomaDoAviso: async () => "pt-BR" }));

import { GET, HEAD } from "@/app/p/[token]/route";

const TOKEN = `prp_${"A".repeat(43)}`;
const NAVEGADOR = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1";
const proposta = {
  organizationId: "org-a",
  propostaId: "prop-1",
  status: "enviada",
  pdfPath: "org-a/prop-1.pdf",
  numero: 7,
  ano: 2026,
};

const pedido = (ua: string | null = NAVEGADOR, metodo = "GET") =>
  new Request(`https://crm.test/p/${TOKEN}?organization_id=org-b`, {
    method: metodo,
    headers: { "x-forwarded-for": "192.0.2.1", ...(ua ? { "user-agent": ua } : {}) },
  });
const params = (token = TOKEN) => ({ params: Promise.resolve({ token }) });

beforeEach(() => {
  vi.clearAllMocks();
  m.rate.mockResolvedValue({ allowed: true });
  m.admin.mockReturnValue({ storage: { from: () => ({ download: m.download }) } });
  m.abrir.mockResolvedValue({ estado: "disponivel", proposta });
  m.capacidades.mockResolvedValue(["propostas"]);
  m.download.mockResolvedValue({ data: new Blob([new Uint8Array([37, 80, 68, 70])]), error: null });
});

describe("GET /p/<token> — link rastreado da proposta", () => {
  it("entrega o PDF da proposta e conta a abertura do navegador", async () => {
    const r = await GET(pedido(), params());
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-disposition")).toContain("proposta-0007-2026.pdf");
    expect(r.headers.get("cache-control")).toContain("no-store");
    const [, token, visitante] = m.abrir.mock.calls[0]!;
    expect(token).toBe(TOKEN);
    expect(typeof visitante).toBe("string");
    expect(visitante).not.toContain("192.0.2.1");
  });

  it("a organização sai da linha do link, nunca da URL", async () => {
    await GET(pedido(), params());
    expect(m.capacidades).toHaveBeenCalledWith(expect.anything(), "org-a");
  });

  it("a prévia do WhatsApp recebe o PDF, mas não conta abertura", async () => {
    const r = await GET(pedido("WhatsApp/2.23.20.0 A"), params());
    expect(r.status).toBe(200);
    expect(m.abrir.mock.calls[0]![2]).toBeNull();
  });

  it("HEAD responde sem corpo e não conta abertura", async () => {
    const r = await HEAD(pedido(NAVEGADOR, "HEAD"), params());
    expect(r.status).toBe(200);
    expect(m.abrir.mock.calls[0]![2]).toBeNull();
    expect(await r.text()).toBe("");
  });

  it("token fora da forma não consulta o banco", async () => {
    const r = await GET(pedido(), params("prp_curto"));
    expect(r.status).toBe(404);
    expect(m.admin).not.toHaveBeenCalled();
  });

  it("token desconhecido sai como não encontrada", async () => {
    m.abrir.mockResolvedValue({ estado: "nao_encontrada" });
    const r = await GET(pedido(), params());
    expect(r.status).toBe(404);
    expect(r.headers.get("content-type")).toContain("text/html");
  });

  it("organização com Propostas desligado sai como não encontrada", async () => {
    m.capacidades.mockResolvedValue([]);
    const r = await GET(pedido(), params());
    expect(r.status).toBe(404);
    expect(m.download).not.toHaveBeenCalled();
  });

  it("proposta cancelada ou substituída mostra a página de indisponível", async () => {
    m.abrir.mockResolvedValue({ estado: "indisponivel", proposta: { ...proposta, status: "substituida" } });
    const r = await GET(pedido(), params());
    expect(r.status).toBe(410);
    expect(await r.text()).toContain("não está mais disponível");
    expect(m.download).not.toHaveBeenCalled();
  });

  it("falha inesperada mostra página de erro com o mesmo ID do log", async () => {
    m.abrir.mockRejectedValue(new Error("banco fora"));
    const r = await GET(pedido(), params());
    expect(r.status).toBe(500);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(r.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(await r.text()).not.toContain(TOKEN);
  });

  it("o limite por IP bloqueia antes de qualquer consulta", async () => {
    m.rate.mockResolvedValue({ allowed: false });
    const r = await GET(pedido(), params());
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
    expect(m.admin).not.toHaveBeenCalled();
  });
});
