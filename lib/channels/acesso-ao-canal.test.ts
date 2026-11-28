import { beforeEach, describe, expect, it, vi } from "vitest";

const audit = vi.fn(async () => {});
vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => audit(...(a as [])) }));

import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import {
  __limparRegistrosDaAuditoria,
  acessoAoCanal,
  assertPodeResponderPeloCanal,
  registrarAcessoDoAdminAoPrivado,
  SEM_PERMISSAO_DE_RESPOSTA,
} from "./acesso-ao-canal";

const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL = "44444444-4444-4444-8444-444444444444";
const PESSOA = "55555555-5555-4555-8555-555555555555";

function banco(linhas: unknown[] | null, erro: { message: string } | null = null) {
  const rpc = vi.fn(async () => ({ data: linhas, error: erro }));
  return { supabase: { rpc } as never, rpc };
}
const ctx = (tipo: "user" | "ai_agent" = "user"): HandlerCtx =>
  ({ organization_id: ORG, actor: { type: tipo, id: PESSOA }, requestId: "req-1" }) as HandlerCtx;

beforeEach(() => {
  audit.mockClear();
  __limparRegistrosDaAuditoria();
});

describe("acessoAoCanal", () => {
  it("pergunta ao banco pela organização e pela conexão", async () => {
    const { supabase, rpc } = banco([{ estado: "restrita", can_view: true, can_reply: false, can_export: false, via_admin: false }]);
    expect(await acessoAoCanal(supabase, ORG, CANAL)).toMatchObject({ estado: "restrita", can_reply: false });
    expect(rpc).toHaveBeenCalledWith("fn_acesso_ao_canal", { p_org: ORG, p_canal: CANAL });
  });

  it("sem sessão (service role) não há linha: devolve null", async () => {
    expect(await acessoAoCanal(banco([]).supabase, ORG, CANAL)).toBeNull();
  });
});

describe("assertPodeResponderPeloCanal", () => {
  it("⭐ quem não pode responder recebe 403 com o código próprio", async () => {
    const { supabase } = banco([{ estado: "restrita", can_view: true, can_reply: false, can_export: false, via_admin: false }]);
    const erro = await assertPodeResponderPeloCanal(supabase, ctx(), CANAL).catch((e) => e);
    expect(erro).toBeInstanceOf(ApiError);
    expect(erro).toMatchObject({ status: 403, code: SEM_PERMISSAO_DE_RESPOSTA });
  });

  it("quem pode responder passa", async () => {
    const { supabase } = banco([{ estado: "aberta", can_view: true, can_reply: true, can_export: true, via_admin: false }]);
    await expect(assertPodeResponderPeloCanal(supabase, ctx(), CANAL)).resolves.toBeUndefined();
  });

  it("IA, automação e campanha não são conferidas (não têm convite)", async () => {
    const { supabase, rpc } = banco([{ estado: "privada", can_view: false, can_reply: false, can_export: false, via_admin: false }]);
    await expect(assertPodeResponderPeloCanal(supabase, ctx("ai_agent"), CANAL)).resolves.toBeUndefined();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sem sessão (service role) não veta", async () => {
    await expect(assertPodeResponderPeloCanal(banco([]).supabase, ctx(), CANAL)).resolves.toBeUndefined();
  });
});

describe("registrarAcessoDoAdminAoPrivado", () => {
  const args = { organizationId: ORG, userId: PESSOA, canalId: CANAL, conversaId: "c-1" };

  it("⭐ o admin sem convite numa conexão privada vai para a auditoria, uma vez por hora", async () => {
    const { supabase } = banco([{ estado: "privada", can_view: true, can_reply: true, can_export: true, via_admin: true }]);
    let agora = 1_000_000;
    expect(await registrarAcessoDoAdminAoPrivado(supabase, args, () => agora)).toBe(true);
    expect(await registrarAcessoDoAdminAoPrivado(supabase, args, () => agora + 60_000)).toBe(true);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "channel.private_admin_access",
      organizationId: ORG,
      resourceId: "c-1",
      metadata: { channel_session_id: CANAL },
    }));
    agora += 60 * 60 * 1000;
    await registrarAcessoDoAdminAoPrivado(supabase, args, () => agora);
    expect(audit).toHaveBeenCalledTimes(2);
  });

  it("o convidado (ou a conexão aberta) não gera registro", async () => {
    const { supabase } = banco([{ estado: "privada", can_view: true, can_reply: true, can_export: true, via_admin: false }]);
    expect(await registrarAcessoDoAdminAoPrivado(supabase, args)).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });

  it("conversa sem conexão não consulta nada", async () => {
    const { supabase, rpc } = banco([]);
    expect(await registrarAcessoDoAdminAoPrivado(supabase, { ...args, canalId: null })).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});
