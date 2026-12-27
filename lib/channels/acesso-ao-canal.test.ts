import { beforeEach, describe, expect, it, vi } from "vitest";

const audit = vi.fn(async () => {});
vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => audit(...(a as [])) }));

import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import {
  __limparRegistrosDaAuditoria,
  acessoAoCanal,
  assertIntegracaoPodeEnviar,
  assertPodeResponderPeloCanal,
  atorDeIntegracao,
  atorDeServico,
  atorSemAcessoAoPrivado,
  conexaoEhPrivada,
  filtroSemConexoesPrivadas,
  idsDeConexoesPrivadas,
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

describe("integrações e a conexão privada", () => {
  it("só a pessoa não é ator de serviço", () => {
    expect(atorDeServico({ type: "user", id: PESSOA })).toBe(false);
    expect(atorDeServico({ type: "ai_agent", id: "run", role: "agent" })).toBe(true);
    expect(atorDeServico({ type: "api_token", id: "t" })).toBe(true);
  });

  it("⭐ abrir pelo id: só a pessoa e o motor do agente; o token não", () => {
    expect(atorSemAcessoAoPrivado({ type: "user", id: PESSOA })).toBe(false);
    expect(atorSemAcessoAoPrivado({ type: "ai_agent", id: "run", role: "agent" })).toBe(false);
    expect(atorSemAcessoAoPrivado({ type: "ai_agent", id: "run", role: "agent", api_token_id: "tok" })).toBe(true);
    expect(atorSemAcessoAoPrivado({ type: "api_token", id: "t" })).toBe(true);
  });

  it("⭐ enviar: o token e o módulo são integração; o motor do agente e a automação não", () => {
    expect(atorDeIntegracao({ type: "ai_agent", id: "run", role: "agent", api_token_id: "tok" })).toBe(true);
    expect(atorDeIntegracao({ type: "api_token", id: "t" })).toBe(true);
    expect(atorDeIntegracao({ type: "ai_agent", id: "run", role: "agent" })).toBe(false);
    expect(atorDeIntegracao({ type: "webhook_source", id: "automation:1" })).toBe(false);
    expect(atorDeIntegracao({ type: "user", id: PESSOA })).toBe(false);
  });

  it("o filtro guarda a conversa sem conexão", () => {
    expect(filtroSemConexoesPrivadas([])).toBeNull();
    expect(filtroSemConexoesPrivadas(["a", "b"])).toBe("channel_session_id.is.null,channel_session_id.not.in.(a,b)");
  });

  it("⭐ a lista de escondidas deixa de fora a privada que o admin liberou, e só ela", async () => {
    const filtros: unknown[][] = [];
    const q = {
      select: () => q,
      eq: (...a: unknown[]) => { filtros.push(a); return q; },
      limit: async () => ({ data: [{ id: "escondida" }], error: null }),
    };
    expect(await idsDeConexoesPrivadas({ from: () => q } as never, ORG)).toEqual(["escondida"]);
    expect(filtros).toEqual([["organization_id", ORG], ["is_private", true], ["integracoes_leem", false]]);
  });

  it("conexão privada? erro de leitura conta como privada (falha fechada)", async () => {
    const consulta = (resposta: unknown) => {
      const q = { select: () => q, eq: () => q, limit: async () => resposta };
      return { from: () => q } as never;
    };
    expect(await conexaoEhPrivada(consulta({ data: [{ is_private: true }], error: null }), ORG, CANAL)).toBe(true);
    expect(await conexaoEhPrivada(consulta({ data: [{ is_private: false }], error: null }), ORG, CANAL)).toBe(false);
    // Liberada pelo admin para leitura das integrações.
    expect(await conexaoEhPrivada(consulta({ data: [{ is_private: true, integracoes_leem: true }], error: null }), ORG, CANAL)).toBe(false);
    expect(await conexaoEhPrivada(consulta({ data: null, error: { message: "x" } }), ORG, CANAL)).toBe(true);
    expect(await conexaoEhPrivada(consulta({ data: [], error: null }), ORG, null)).toBe(false);
  });

  describe("⭐ enviar pela conexão privada exige as duas chaves", () => {
    const token = { ...ctx(), actor: { type: "api_token", id: "t" } } as HandlerCtx;
    const envio = (quem: HandlerCtx, privada: boolean, resposta: unknown) => {
      const filtros: unknown[][] = [];
      const q = {
        select: () => q,
        eq: (...a: unknown[]) => { filtros.push(a); return q; },
        limit: async () => resposta,
      };
      const from = vi.fn(() => q);
      return { from, filtros, feito: assertIntegracaoPodeEnviar({ from } as never, quem, CANAL, privada) };
    };
    const linha = (leem: boolean, enviam: boolean) => ({ data: [{ integracoes_leem: leem, integracoes_enviam: enviam }], error: null });

    it("ler e enviar ligadas: passa, e a consulta é presa à organização", async () => {
      const e = envio(token, true, linha(true, true));
      await expect(e.feito).resolves.toBeUndefined();
      expect(e.filtros).toEqual([["id", CANAL], ["organization_id", ORG]]);
    });

    it("só ler: 403 com o motivo", async () => {
      await expect(envio(token, true, linha(true, false)).feito).rejects.toMatchObject({ status: 403 });
    });

    it.each([
      ["nenhuma das duas", linha(false, false)],
      ["enviar sem ler", linha(false, true)],
      ["erro de leitura", { data: null, error: { message: "x" } }],
      ["conexão de outra organização", { data: [], error: null }],
    ])("%s: 404, sem revelar a conversa", async (_nome, resposta) => {
      await expect(envio(token, true, resposta).feito).rejects.toMatchObject({ status: 404 });
    });

    it("pessoa, ou conexão que não é privada, nem consulta", async () => {
      for (const e of [envio(ctx("user"), true, linha(false, false)), envio(token, false, linha(false, false))]) {
        await expect(e.feito).resolves.toBeUndefined();
        expect(e.from).not.toHaveBeenCalled();
      }
    });
  });
});
