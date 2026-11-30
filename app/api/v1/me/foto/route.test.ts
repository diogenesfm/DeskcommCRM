// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { orgAtivaDaApi } from "@/lib/auth/require-role";
import { loadAuthUser } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { recusaDoAntivirus } from "@/lib/seguranca/recusa-de-arquivo";

/**
 * A FOTO DO USUÁRIO (docs/specs/foto-do-usuario.md) — a rota troca só a foto
 * de quem está logado, grava no prefixo dessa pessoa, passa pelo antivírus e
 * nunca apaga a foto de outra pessoa, mesmo com o `user_metadata` adulterado.
 */

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({
  orgAtivaDaApi: vi.fn(async () => ({ ok: true, org: null })),
}));
vi.mock("@/lib/auth/cache-curto", () => ({ invalidarUsuario: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/seguranca/recusa-de-arquivo", () => ({ recusaDoAntivirus: vi.fn(async () => null) }));

const EU = "11111111-1111-4111-8111-111111111111";
const OUTRA = "22222222-2222-4222-8222-222222222222";
const MINHA_ANTIGA = `${EU}/33333333-3333-4333-8333-333333333333.jpg`;
const DA_OUTRA = `${OUTRA}/44444444-4444-4444-8444-444444444444.jpg`;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

const upload = vi.fn();
const remove = vi.fn();
const updateUser = vi.fn();

function montar(caminhoAnterior: string | null) {
  vi.mocked(loadAuthUser).mockResolvedValue({ id: EU } as never);
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: { id: EU, user_metadata: { avatar_path: caminhoAnterior } } } }),
      updateUser,
    },
  } as never);
  vi.mocked(createAdminClient).mockReturnValue({
    storage: { from: () => ({ upload, remove }) },
  } as never);
}

function pedido(bytes: Uint8Array, nome = "foto.png"): NextRequest {
  const form = new FormData();
  form.append("file", new File([bytes as BlobPart], nome));
  return new NextRequest("http://localhost/api/v1/me/foto", { method: "POST", body: form });
}

beforeEach(() => {
  vi.clearAllMocks();
  upload.mockResolvedValue({ error: null });
  remove.mockResolvedValue({ error: null });
  updateUser.mockResolvedValue({ error: null });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://crm.exemplo.com");
});

describe("POST /api/v1/me/foto", () => {
  it("sem sessão: 401 e nada gravado", async () => {
    montar(null);
    vi.mocked(loadAuthUser).mockResolvedValue(null);
    const { POST } = await import("./route");
    const r = await POST(pedido(PNG));
    expect(r.status).toBe(401);
    expect(upload).not.toHaveBeenCalled();
  });

  it("grava no prefixo da pessoa, aponta o perfil e apaga a foto antiga dela", async () => {
    montar(MINHA_ANTIGA);
    const { POST } = await import("./route");
    const r = await POST(pedido(PNG));
    expect(r.status).toBe(200);
    const caminho = upload.mock.calls[0]?.[0] as string;
    expect(caminho.startsWith(`${EU}/`)).toBe(true);
    expect(caminho.endsWith(".png")).toBe(true);
    const dados = updateUser.mock.calls[0]?.[0]?.data;
    expect(dados.avatar_path).toBe(caminho);
    expect(dados.avatar_url).toBe(`https://crm.exemplo.com/storage/v1/object/public/user-photos/${caminho}`);
    expect(remove).toHaveBeenCalledWith([MINHA_ANTIGA]);
  });

  it("metadata adulterado com a foto de OUTRA pessoa: não apaga a dela", async () => {
    montar(DA_OUTRA);
    const { POST } = await import("./route");
    const r = await POST(pedido(PNG));
    expect(r.status).toBe(200);
    expect(remove).not.toHaveBeenCalled();
  });

  it("empresa suspensa: a recusa volta e nada sobe", async () => {
    montar(null);
    vi.mocked(orgAtivaDaApi).mockResolvedValueOnce({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);
    const { POST } = await import("./route");
    const r = await POST(pedido(PNG));
    expect(r.status).toBe(403);
    expect(upload).not.toHaveBeenCalled();
  });

  it("SVG é recusado antes de subir", async () => {
    montar(null);
    const { POST } = await import("./route");
    const r = await POST(pedido(SVG, "foto.svg"));
    expect(r.status).toBe(415);
    expect(upload).not.toHaveBeenCalled();
  });

  it("o antivírus recusa: a resposta dele volta e nada sobe", async () => {
    montar(null);
    vi.mocked(recusaDoAntivirus).mockResolvedValueOnce(new Response(null, { status: 422 }));
    const { POST } = await import("./route");
    const r = await POST(pedido(PNG));
    expect(r.status).toBe(422);
    expect(upload).not.toHaveBeenCalled();
  });

  it("se o perfil não grava, o arquivo novo é apagado e a antiga fica", async () => {
    montar(MINHA_ANTIGA);
    updateUser.mockResolvedValueOnce({ error: { message: "falhou" } });
    const { POST } = await import("./route");
    const r = await POST(pedido(PNG));
    expect(r.status).toBe(500);
    const novo = upload.mock.calls[0]?.[0] as string;
    expect(remove).toHaveBeenCalledWith([novo]);
    expect(remove).not.toHaveBeenCalledWith([MINHA_ANTIGA]);
  });
});

describe("DELETE /api/v1/me/foto", () => {
  it("limpa o ponteiro e apaga a foto da pessoa", async () => {
    montar(MINHA_ANTIGA);
    const { DELETE } = await import("./route");
    const r = await DELETE(new NextRequest("http://localhost/api/v1/me/foto", { method: "DELETE" }));
    expect(r.status).toBe(200);
    expect(updateUser.mock.calls[0]?.[0]?.data).toEqual({ avatar_path: null, avatar_url: null });
    expect(remove).toHaveBeenCalledWith([MINHA_ANTIGA]);
  });
});
