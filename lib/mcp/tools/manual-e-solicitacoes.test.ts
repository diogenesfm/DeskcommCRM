import { describe, expect, it } from "vitest";

import type { McpContext } from "../types";
import { catalogEntry } from "./catalog";
import { crmCreateDevRequest, crmListDevRequests, crmSearchManual } from "./manual-e-solicitacoes";

type Chamada = [string, ...unknown[]];

/** Cliente falso: grava as chamadas e devolve, por tabela, a resposta combinada. */
function banco(respostas: Record<string, { data: unknown; error?: unknown }>) {
  const chamadas: Chamada[] = [];
  const consulta = (nome: string) => {
    const r = { error: null, ...(respostas[nome] ?? { data: [] }) };
    const q: Record<string, unknown> = { then: (f: (v: unknown) => unknown) => Promise.resolve(r).then(f) };
    for (const m of ["select", "eq", "in", "order", "limit", "insert", "maybeSingle", "single"]) {
      q[m] = (...args: unknown[]) => {
        chamadas.push([`${nome}.${m}`, ...args]);
        return q;
      };
    }
    return q;
  };
  const supabase = {
    from: consulta,
    rpc: (nome: string, args: unknown) => {
      chamadas.push([nome, args]);
      return Promise.resolve({ error: null, ...(respostas[nome] ?? { data: [] }) });
    },
  };
  const ctx = { supabase, organizationId: "org-1", apiTokenId: "tok-1", actor: { type: "api_token" } } as unknown as McpContext;
  return { ctx, chamadas };
}

const pedido = { tipo: "recurso" as const, titulo: "Filtrar por sala", descricao: "Ver a agenda de uma sala só." };

describe("crm_search_manual", () => {
  it("sem argumento lista as páginas", async () => {
    const { ctx } = banco({ manual_do_sistema: { data: [{ arquivo: "1", pagina: "Inbox", versao: "v1" }] } });
    expect(await crmSearchManual.handler({}, ctx)).toEqual({ paginas: [{ arquivo: "1", pagina: "Inbox", versao: "v1" }] });
  });

  it("página que não existe cai na busca, em vez de responder vazio", async () => {
    const { ctx, chamadas } = banco({ manual_do_sistema: { data: [] }, fn_buscar_no_manual: { data: [{ pagina: "Agenda" }] } });
    const r = (await crmSearchManual.handler({ pagina: "Agendas" }, ctx)) as { secoes: unknown[] };
    expect(r.secoes).toHaveLength(1);
    expect(chamadas).toContainEqual(["fn_buscar_no_manual", { p_busca: "Agendas", p_limite: 5 }]);
  });

  it("não achar é declarado, e falha de leitura não vira 'não existe'", async () => {
    const vazio = await crmSearchManual.handler({ busca: "xyz" }, banco({}).ctx);
    expect(crmSearchManual.motivoDoVazio?.(vazio)).toBe("nao_encontrado_no_manual");
    const erro = await crmSearchManual.handler(
      { busca: "xyz" },
      banco({ fn_buscar_no_manual: { data: null, error: { message: "x" } } }).ctx,
    );
    expect(erro).toMatchObject({ erro: "leitura_falhou" });
  });
});

describe("crm_create_dev_request", () => {
  it("grava na organização do token, com quem criou o token e urgência média", async () => {
    const { ctx, chamadas } = banco({
      api_tokens: { data: { created_by: "user-1" } },
      solicitacoes_de_desenvolvimento: { data: { numero: 7, titulo: pedido.titulo, situacao: "nova" } },
    });
    expect(await crmCreateDevRequest.handler(pedido, ctx)).toEqual({
      solicitacao: { numero: 7, titulo: pedido.titulo, situacao: "nova" },
    });
    expect(chamadas.find(([n]) => n === "solicitacoes_de_desenvolvimento.insert")?.[1]).toMatchObject({
      organization_id: "org-1",
      solicitado_por: "user-1",
      urgencia: "media",
    });
    expect(chamadas).toContainEqual(["api_tokens.eq", "organization_id", "org-1"]);
  });

  it("falha ao gravar é dita, nunca um número inventado", async () => {
    const { ctx } = banco({ solicitacoes_de_desenvolvimento: { data: null, error: { message: "x" } } });
    expect(await crmCreateDevRequest.handler(pedido, ctx)).toMatchObject({ erro: "nao_registrada" });
  });

  it("o texto do pedido não vai para a auditoria", () => {
    expect(crmCreateDevRequest.redigirParaAuditoria?.({ ...pedido, urgencia: "alta" })).toEqual({ tipo: "recurso", urgencia: "alta" });
  });
});

describe("crm_list_dev_requests", () => {
  it("filtra pela organização e, por padrão, só as abertas", async () => {
    const { ctx, chamadas } = banco({});
    await crmListDevRequests.handler({}, ctx);
    expect(chamadas).toContainEqual(["solicitacoes_de_desenvolvimento.eq", "organization_id", "org-1"]);
    expect(chamadas).toContainEqual([
      "solicitacoes_de_desenvolvimento.in",
      "situacao",
      ["nova", "em_analise", "em_construcao"],
    ]);
  });

  it("pelo número traz em qualquer situação, ainda dentro da organização", async () => {
    const { ctx, chamadas } = banco({});
    await crmListDevRequests.handler({ numero: 3 }, ctx);
    expect(chamadas).toContainEqual(["solicitacoes_de_desenvolvimento.eq", "numero", 3]);
    expect(chamadas).toContainEqual(["solicitacoes_de_desenvolvimento.eq", "organization_id", "org-1"]);
    expect(chamadas.some(([n]) => n.endsWith(".in"))).toBe(false);
  });
});

it("nenhuma das três chega ao agente que atende cliente", () => {
  for (const t of [crmSearchManual, crmCreateDevRequest, crmListDevRequests]) expect(catalogEntry(t.name)?.apenasHumano).toBe(true);
});
