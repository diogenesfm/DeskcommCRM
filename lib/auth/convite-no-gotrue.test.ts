/**
 * A PORTA QUE O CONVITE USA QUANDO O GOTRUE ESTÁ FECHADO (#1653).
 *
 * `disable_signup` é a única trava do GoTrue que fecha `POST /auth/v1/signup`
 * para quem tem a anon key — e ela fecha TAMBÉM o convite, porque o convite
 * cria a conta por ali. Este arquivo guarda as duas metades do conserto:
 *
 *   1. `lerConfigPublicaDoGoTrue` — a pergunta pública que decide qual caminho
 *      a server action usa. `null` (rede fora, resposta estranha) não pode virar
 *      nem "aberto" nem "fechado": os dois erros têm vítima diferente.
 *   2. `criarContaDeConvite` — a conta nasce pela admin API (que o
 *      `disable_signup` não alcança) e o e-mail de confirmação sai pelo
 *      `/resend`, do jeito que o fluxo `/auth/confirm` já espera. Se o e-mail
 *      não sair, a conta é APAGADA: este caminho existe para NÃO deixar conta
 *      órfã para trás.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const admin = vi.hoisted(() => ({
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  resend: vi.fn(),
  entrar: vi.fn(),
  listUsers: vi.fn(),
  updateUserById: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({ auth: { admin: { createUser: admin.createUser, deleteUser: admin.deleteUser, listUsers: admin.listUsers, updateUserById: admin.updateUserById } } })),
}));
const invalidarUsuario = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/cache-curto", () => ({ invalidarUsuario }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const convite = async () => await import("./convite-no-gotrue");

function responderSettings(corpo: unknown, ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok, json: async () => corpo }) as Response),
  );
}

const entrada = {
  email: "convidada@exemplo.test",
  password: "SenhaForte!2026",
  inviteToken: "token-assinado-do-convite",
  fullName: "Convidada da Silva",
  emailRedirectTo: "https://crm.exemplo.test/auth/confirm?type=signup",
};

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lerConfigPublicaDoGoTrue", () => {
  it("URL do Supabase com barra final não vira `//auth` (404 no gateway)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/env", () => ({
      env: { NEXT_PUBLIC_SUPABASE_URL: "https://sb.exemplo.test/", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" },
    }));
    try {
      responderSettings({ disable_signup: true });
      const { lerConfigPublicaDoGoTrue } = await convite();
      await lerConfigPublicaDoGoTrue();
      expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe("https://sb.exemplo.test/auth/v1/settings");
    } finally {
      vi.doUnmock("@/lib/env");
      vi.resetModules();
    }
  });

  it("lê `disable_signup` do endpoint público", async () => {
    responderSettings({ disable_signup: true, mailer_autoconfirm: false });
    await expect((await convite()).lerConfigPublicaDoGoTrue()).resolves.toEqual({ disable_signup: true });
  });

  it("cadastro aberto é `false`, não ausência de resposta", async () => {
    responderSettings({ disable_signup: false });
    await expect((await convite()).lerConfigPublicaDoGoTrue()).resolves.toEqual({ disable_signup: false });
  });

  it("rede fora → `null` (nunca lança: isto roda no meio do cadastro)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    await expect((await convite()).lerConfigPublicaDoGoTrue()).resolves.toBeNull();
  });

  it("resposta sem o campo → `null`: não sei não vira 'aberto'", async () => {
    responderSettings({ external: {} });
    await expect((await convite()).lerConfigPublicaDoGoTrue()).resolves.toBeNull();
  });

  it("HTTP 500 do GoTrue → `null`", async () => {
    responderSettings({ disable_signup: true }, false);
    await expect((await convite()).lerConfigPublicaDoGoTrue()).resolves.toBeNull();
  });
});

describe("criarContaDeConvite", () => {
  beforeEach(() => {
    vi.mocked(createClient).mockResolvedValue({ auth: { resend: admin.resend, signInWithPassword: admin.entrar } } as never);
  });

  it("cria pela admin API com o convite no user_metadata e manda o e-mail", async () => {
    admin.createUser.mockResolvedValue({ data: { user: { id: "u-1" } }, error: null });
    admin.resend.mockResolvedValue({ error: null });

    const r = await (await convite()).criarContaDeConvite(entrada);

    expect(r).toEqual({ ok: true, sessao_ativa: false });
    // `email_confirm: false` é o que mantém a prova de caixa postal: a conta
    // só ativa pelo e-mail que chega NO ENDEREÇO DO CONVITE.
    expect(admin.createUser).toHaveBeenCalledWith({
      email: entrada.email,
      password: entrada.password,
      email_confirm: false,
      user_metadata: { invite_token: entrada.inviteToken, full_name: entrada.fullName },
    });
    // O `createUser` do GoTrue não dispara e-mail nenhum (medido no fonte
    // v2.196.0) — sem este reenvio a pessoa esperaria um link que nunca sai.
    expect(admin.resend).toHaveBeenCalledWith({
      type: "signup",
      email: entrada.email,
      options: { emailRedirectTo: entrada.emailRedirectTo },
    });
  });

  it("conta já existe → `conta_ja_existe` (não é falha de infra)", async () => {
    admin.createUser.mockResolvedValue({
      data: null,
      error: { message: "A user with this email address has already been registered", code: "email_exists", status: 422 },
    });

    const r = await (await convite()).criarContaDeConvite(entrada);

    expect(r).toEqual({ ok: false, motivo: "conta_ja_existe" });
    expect(admin.resend).not.toHaveBeenCalled();
  });

  it("e-mail de confirmação não saiu → APAGA a conta e devolve erro", async () => {
    admin.createUser.mockResolvedValue({ data: { user: { id: "u-2" } }, error: null });
    admin.resend.mockResolvedValue({ error: { message: "smtp indisponível", status: 500 } });
    admin.deleteUser.mockResolvedValue({ error: null });

    const r = await (await convite()).criarContaDeConvite(entrada);

    expect(r).toEqual({ ok: false, motivo: "email_de_confirmacao_falhou", detalhe: "smtp indisponível" });
    // Sem esta linha, a próxima tentativa da mesma pessoa cairia em
    // "conta já existe" com um e-mail que nunca chegou — conta órfã, que é o
    // defeito que a issue #1653 existe para fechar.
    expect(admin.deleteUser).toHaveBeenCalledWith("u-2");
  });

  it("⭐ convite aberto pelo e-mail: conta nasce confirmada, já entra e NÃO sai segundo e-mail", async () => {
    admin.createUser.mockResolvedValue({ data: { user: { id: "u-3" } }, error: null });
    admin.entrar.mockResolvedValue({ data: { session: { access_token: "t" } }, error: null });

    const r = await (await convite()).criarContaDeConvite({ ...entrada, emailJaProvado: true });

    expect(r).toEqual({ ok: true, sessao_ativa: true, user_id: "u-3" });
    expect(admin.createUser).toHaveBeenCalledWith(expect.objectContaining({ email_confirm: true }));
    expect(admin.entrar).toHaveBeenCalledWith({ email: entrada.email, password: entrada.password });
    expect(admin.resend).not.toHaveBeenCalled();
  });

  it("conta confirmada, mas a entrada falhou: manda entrar, sem apagar a conta nem prometer e-mail", async () => {
    admin.createUser.mockResolvedValue({ data: { user: { id: "u-4" } }, error: null });
    admin.entrar.mockResolvedValue({ data: { session: null }, error: { message: "fora do ar" } });

    const r = await (await convite()).criarContaDeConvite({ ...entrada, emailJaProvado: true });

    expect(r).toEqual({ ok: false, motivo: "conta_ja_existe", detalhe: "fora do ar" });
    expect(admin.deleteUser).not.toHaveBeenCalled();
    expect(admin.resend).not.toHaveBeenCalled();
  });

  describe("⭐ link do e-mail com conta anterior no mesmo endereço", () => {
    const existe = { data: null, error: { message: "already been registered", code: "email_exists", status: 422 } };
    const contaAntiga = (extra: object) => ({
      data: { users: [{ id: "outra", email: "x@y.test" }, { id: "u-5", email: "Convidada@exemplo.test", ...extra }] },
      error: null,
    });

    it("nunca confirmada: quem provou a caixa postal define a senha e entra", async () => {
      admin.createUser.mockResolvedValue(existe);
      admin.listUsers.mockResolvedValue(contaAntiga({ email_confirmed_at: null }));
      admin.updateUserById.mockResolvedValue({ data: { user: { id: "u-5" } }, error: null });
      admin.entrar.mockResolvedValue({ data: { session: { access_token: "t" } }, error: null });

      const r = await (await convite()).criarContaDeConvite({ ...entrada, emailJaProvado: true });

      expect(r).toEqual({ ok: true, sessao_ativa: true, user_id: "u-5" });
      expect(invalidarUsuario).toHaveBeenCalledWith("u-5");
      expect(admin.updateUserById).toHaveBeenCalledWith("u-5", {
        password: entrada.password,
        email_confirm: true,
        user_metadata: { invite_token: entrada.inviteToken, full_name: entrada.fullName },
      });
    });

    it.each([
      { email_confirmed_at: "2026-01-01T00:00:00Z" },
      { email_confirmed_at: null, last_sign_in_at: "2026-01-01T00:00:00Z" },
    ])("conta em uso (%o): a senha dela NUNCA é trocada", async (extra) => {
      admin.createUser.mockResolvedValue(existe);
      admin.listUsers.mockResolvedValue(contaAntiga(extra));

      const r = await (await convite()).criarContaDeConvite({ ...entrada, emailJaProvado: true });

      expect(r).toEqual({ ok: false, motivo: "conta_ja_existe" });
      expect(admin.updateUserById).not.toHaveBeenCalled();
      expect(admin.entrar).not.toHaveBeenCalled();
    });

    it("link copiado: não procura nem altera conta nenhuma", async () => {
      admin.createUser.mockResolvedValue(existe);
      expect(await (await convite()).criarContaDeConvite(entrada)).toEqual({ ok: false, motivo: "conta_ja_existe" });
      expect(admin.listUsers).not.toHaveBeenCalled();
      expect(admin.updateUserById).not.toHaveBeenCalled();
    });
  });

  it("429 do GoTrue vira `rate_limited`, igual ao caminho de sempre", async () => {
    admin.createUser.mockResolvedValue({
      data: null,
      error: { message: "rate limit exceeded", status: 429 },
    });

    const r = await (await convite()).criarContaDeConvite(entrada);

    expect(r).toEqual({ ok: false, motivo: "rate_limited" });
  });
});
