// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { recusaDoAntivirus } from "@/lib/seguranca/recusa-de-arquivo";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * O LOGO DO CANAL (docs/specs/cor-e-logo-do-canal.md) — mesmos filtros da foto
 * do usuário: papel, tamanho, SVG recusado, tipo pelos bytes, antivírus com
 * falha fechada; sobe no prefixo do canal, grava o ponteiro e só então apaga o
 * logo anterior, e só se ele for deste canal.
 */

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/seguranca/recusa-de-arquivo", () => ({ recusaDoAntivirus: vi.fn(async () => null) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL = "22222222-2222-4222-8222-222222222222";
const OUTRO_CANAL = "33333333-3333-4333-8333-333333333333";
const EU = "55555555-5555-4555-8555-555555555555";
const ANTIGO = `${ORG}/${CANAL}/44444444-4444-4444-8444-444444444444.png`;
const DE_OUTRO = `${ORG}/${OUTRO_CANAL}/66666666-6666-4666-8666-666666666666.png`;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

const upload = vi.fn();
const remove = vi.fn();
const atualizacoes: Array<Record<string, unknown>> = [];
const filtros: Array<[string, unknown]> = [];
let erroAoGravar: { message: string } | null = null;

function banco(antes: { logo_caminho: string | null } | null) {
  vi.mocked(createAdminClient).mockReturnValue({
    storage: { from: () => ({ upload, remove }) },
    from: () => {
      let payload: Record<string, unknown> | null = null;
      const q = {
        select: () => q,
        update: (p: Record<string, unknown>) => {
          payload = p;
          atualizacoes.push(p);
          return q;
        },
        eq: (col: string, v: unknown) => {
          filtros.push([col, v]);
          return q;
        },
        is: () => q,
        maybeSingle: async () => {
          if (payload && erroAoGravar) return { data: null, error: erroAoGravar };
          return { data: antes === null ? null : payload ? { id: CANAL, ...payload } : antes, error: null };
        },
      };
      return q;
    },
  } as never);
}

function envio(bytes: Uint8Array, nome = "logo.png") {
  const form = new FormData();
  form.append("file", new File([bytes as BlobPart], nome));
  const req = new NextRequest(`http://localhost/api/v1/channel-sessions/${CANAL}/logo`, {
    method: "POST",
    body: form,
  });
  return [req, { params: Promise.resolve({ id: CANAL }) }] as const;
}

function remocao() {
  const req = new NextRequest(`http://localhost/api/v1/channel-sessions/${CANAL}/logo`, { method: "DELETE" });
  return [req, { params: Promise.resolve({ id: CANAL }) }] as const;
}

beforeEach(() => {
  vi.clearAllMocks();
  atualizacoes.length = 0;
  filtros.length = 0;
  erroAoGravar = null;
  upload.mockResolvedValue({ error: null });
  remove.mockResolvedValue({ error: null });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://crm.exemplo.com");
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: EU },
    org: { orgId: ORG, role: "admin" },
  } as never);
});

describe("POST /api/v1/channel-sessions/[id]/logo", () => {
  it("quem não é administrador recebe a recusa e nada sobe", async () => {
    banco({ logo_caminho: null });
    vi.mocked(requireRole).mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) } as never);
    const { POST } = await import("./route");
    const r = await POST(...envio(PNG));
    expect(r.status).toBe(403);
    expect(upload).not.toHaveBeenCalled();
  });

  it("sobe no prefixo do canal, grava o ponteiro, apaga o anterior e audita", async () => {
    banco({ logo_caminho: ANTIGO });
    const { POST } = await import("./route");
    const r = await POST(...envio(PNG));
    expect(r.status).toBe(200);
    const caminho = upload.mock.calls[0]?.[0] as string;
    expect(caminho).toMatch(new RegExp(`^${ORG}/${CANAL}/[0-9a-f-]{36}\\.png$`));
    expect(atualizacoes).toEqual([{ logo_caminho: caminho }]);
    expect(filtros).toContainEqual(["organization_id", ORG]);
    expect(remove).toHaveBeenCalledWith([ANTIGO]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.appearance_updated",
        organizationId: ORG,
        resourceId: CANAL,
        metadata: expect.objectContaining({ campo: "logo", logo_definido: true }),
      }),
    );
    const corpo = (await r.json()) as { data: { logo_url: string } };
    expect(corpo.data.logo_url).toBe(`https://crm.exemplo.com/storage/v1/object/public/channel-logos/${caminho}`);
  });

  it("ponteiro adulterado com o logo de OUTRO canal: não apaga o dele", async () => {
    banco({ logo_caminho: DE_OUTRO });
    const { POST } = await import("./route");
    const r = await POST(...envio(PNG));
    expect(r.status).toBe(200);
    expect(remove).not.toHaveBeenCalled();
  });

  it("canal de outra empresa ou inexistente: 404 e nada sobe", async () => {
    banco(null);
    const { POST } = await import("./route");
    const r = await POST(...envio(PNG));
    expect(r.status).toBe(404);
    expect(upload).not.toHaveBeenCalled();
  });

  it("SVG é recusado antes de subir", async () => {
    banco({ logo_caminho: null });
    const { POST } = await import("./route");
    const r = await POST(...envio(SVG, "logo.svg"));
    expect(r.status).toBe(415);
    expect(upload).not.toHaveBeenCalled();
  });

  it("arquivo que não é PNG nem JPG é recusado", async () => {
    banco({ logo_caminho: null });
    const { POST } = await import("./route");
    const r = await POST(...envio(new TextEncoder().encode("MZ executavel"), "logo.png"));
    expect(r.status).toBe(415);
    expect(upload).not.toHaveBeenCalled();
  });

  it("acima de 256 KB: 413", async () => {
    banco({ logo_caminho: null });
    const grande = new Uint8Array(256 * 1024 + 1);
    grande.set(PNG);
    const { POST } = await import("./route");
    const r = await POST(...envio(grande));
    expect(r.status).toBe(413);
    expect(upload).not.toHaveBeenCalled();
  });

  it("o antivírus recusa: a resposta dele volta e nada sobe", async () => {
    banco({ logo_caminho: null });
    vi.mocked(recusaDoAntivirus).mockResolvedValueOnce(new Response(null, { status: 503 }));
    const { POST } = await import("./route");
    const r = await POST(...envio(PNG));
    expect(r.status).toBe(503);
    expect(upload).not.toHaveBeenCalled();
  });

  it("se o ponteiro não grava, o arquivo novo é apagado e o anterior fica", async () => {
    banco({ logo_caminho: ANTIGO });
    erroAoGravar = { message: "falhou" };
    const { POST } = await import("./route");
    const r = await POST(...envio(PNG));
    expect(r.status).toBe(500);
    const novo = upload.mock.calls[0]?.[0] as string;
    expect(remove).toHaveBeenCalledWith([novo]);
    expect(remove).not.toHaveBeenCalledWith([ANTIGO]);
  });
});

describe("DELETE /api/v1/channel-sessions/[id]/logo", () => {
  it("limpa o ponteiro primeiro e apaga o arquivo depois", async () => {
    banco({ logo_caminho: ANTIGO });
    const { DELETE } = await import("./route");
    const r = await DELETE(...remocao());
    expect(r.status).toBe(200);
    expect(atualizacoes).toEqual([{ logo_caminho: null }]);
    expect(remove).toHaveBeenCalledWith([ANTIGO]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ campo: "logo", logo_definido: false }) }),
    );
  });

  it("quem não é administrador recebe a recusa e nada muda", async () => {
    banco({ logo_caminho: ANTIGO });
    vi.mocked(requireRole).mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) } as never);
    const { DELETE } = await import("./route");
    const r = await DELETE(...remocao());
    expect(r.status).toBe(403);
    expect(atualizacoes).toHaveLength(0);
    expect(remove).not.toHaveBeenCalled();
  });
});
