import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Módulos por tipo de negócio: a regra, e as portas que ela fecha no servidor.
 * O dublê aplica o filtro de empresa que o código escreveu.
 */
const deps = vi.hoisted(() => ({
  linhas: [] as Array<{ organization_id: string; modulo: string; estado: string }>,
  erro: null as { code: string; message: string } | null,
  tabelas: [] as string[],
}));
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OUTRA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const cliente = {
  from: (tabela: string) => {
    deps.tabelas.push(tabela);
    let achadas = tabela === "organization_modules" ? deps.linhas : [];
    const b = {
      select: () => b,
      eq: (c: string, v: string) => {
        if (tabela === "organization_modules") achadas = achadas.filter((l) => l[c as "modulo"] === v);
        return b;
      },
      in: (c: string, v: string[]) => {
        if (tabela === "organization_modules") achadas = achadas.filter((l) => v.includes(l[c as "modulo"]));
        return b;
      },
      then: (r: (v: unknown) => unknown) => Promise.resolve(deps.erro ? { data: null, error: deps.erro } : { data: achadas, error: null }).then(r),
    };
    return b;
  },
};
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => cliente }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => cliente }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: async () => ({ ok: true, user: { id: "u" }, org: { orgId: ORG, role: "admin" } }) }));

import * as mensagem from "@/app/api/v1/renovacoes/[id]/mensagem/route";
import * as venda from "@/app/api/v1/renovacoes/[id]/route";
import * as importar from "@/app/api/v1/renovacoes/importar/route";
import * as lista from "@/app/api/v1/renovacoes/route";
import { searchable } from "@/lib/navigation/registry";
import { funcaoLigada } from "./funcao-fechada";
import { modulosLigados } from "./modulos";
import { negocioLigado } from "./modulos-de-negocio";

const linha = (modulo: string, estado: string, organization_id = ORG) => ({ organization_id, modulo, estado });
beforeEach(() => {
  deps.linhas = [];
  deps.erro = null;
  deps.tabelas = [];
});

describe("a regra", () => {
  it("sem linha, nada está ligado", () => expect(negocioLigado([])).toEqual([]));

  it("o módulo ligado traz as funções dele, e só as dele", () => {
    expect(negocioLigado([linha("gestao_clinica", "ligado")])).toEqual(["gestao_clinica", "agenda_da_clinica", "fornecedores_da_clinica"]);
  });

  it("função desligada sai sozinha, e a escolha sobrevive ao desligar e religar do módulo", () => {
    const escolha = linha("agenda_da_clinica", "desligado");
    expect(negocioLigado([linha("gestao_clinica", "ligado"), escolha])).toEqual(["gestao_clinica", "fornecedores_da_clinica"]);
    expect(negocioLigado([linha("gestao_clinica", "desligado"), escolha])).toEqual([]);
  });

  it("função ligada não vale sem o módulo", () => expect(negocioLigado([linha("renovacoes", "ligado")])).toEqual([]));
});

describe("por empresa", () => {
  it("ligar em uma empresa não liga na outra, nem na leitura sem empresa", async () => {
    deps.linhas = [linha("assistencia_tecnica", "ligado", OUTRA)];
    const db = cliente as never;
    expect(await modulosLigados(db, OUTRA)).toEqual(["assistencia_tecnica", "renovacoes", "programas"]);
    expect(await modulosLigados(db, ORG)).toEqual([]);
    expect(await modulosLigados(db)).toEqual([]);
    expect(await funcaoLigada("renovacoes", ORG)).toBe(false);
  });

  it("menu e busca só mostram Renovações com a função ligada", () => {
    const tem = (m: Parameters<typeof searchable>[3]) => searchable(false, "admin", undefined, m).some((d) => d.href === "/app/renovacoes");
    expect(tem([])).toBe(false);
    expect(tem(["assistencia_tecnica", "renovacoes"])).toBe(true);
  });
});

describe("as rotas de Renovações", () => {
  const req = (corpo?: unknown) => new NextRequest("http://localhost/api/v1/renovacoes", corpo ? { method: "POST", body: JSON.stringify(corpo) } : {});
  const ctx = { params: Promise.resolve({ id: ORG }) };
  const chamadas: Array<[string, () => Promise<Response>]> = [
    ["lista", () => lista.GET(req())],
    ["importar", () => importar.POST(req({ linhas: [] }))],
    ["corrigir", () => venda.PATCH(req({ situacao: "renovada" }), ctx)],
    ["excluir", () => venda.DELETE(req(), ctx)],
    ["mensagem", () => mensagem.POST(req({ conversation_id: ORG }), ctx)],
  ];

  it.each(chamadas)("%s recusa com 403 e não toca nas vendas", async (_nome, chamar) => {
    const r = await chamar();
    expect(r.status).toBe(403);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("modulo_desligado");
    expect(deps.tabelas).not.toContain("renovacoes");
  });

  it("banco sem resposta é 503, nunca 'desligado'", async () => {
    deps.erro = { code: "57014", message: "x" };
    expect((await lista.GET(req())).status).toBe(503);
  });

  it("ligada, passa da porta", async () => {
    deps.linhas = [linha("assistencia_tecnica", "ligado")];
    await lista.GET(req());
    expect(deps.tabelas).toContain("renovacoes");
  });
});
