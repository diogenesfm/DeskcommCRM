import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/lib/db";
import { registrarPedido, responderSolicitacao } from "./banco";

const criarTarefa = vi.hoisted(() => vi.fn());
vi.mock("@/lib/tarefas/criar-tarefa", () => ({ criarTarefaInterna: criarTarefa }));

type Linha = Record<string, unknown>;
let tabelas: Record<string, Linha[]>;

/** PostgREST mínimo em memória: filtros, inserção, alteração e exclusão. */
function falso(): SupabaseClient {
  const from = (tabela: string) => {
    const filtros: ((l: Linha) => boolean)[] = [];
    let novo: Linha | null = null;
    let mudanca: Linha | null = null;
    let excluir = false;
    const rodar = () => {
      const todas = (tabelas[tabela] ??= []);
      if (novo) {
        const l = { id: `${tabela}-${todas.length + 1}`, situacao: "aberta", ...novo };
        todas.push(l);
        return [l];
      }
      const achadas = todas.filter((l) => filtros.every((f) => f(l)));
      if (mudanca) achadas.forEach((l) => Object.assign(l, mudanca));
      if (excluir) tabelas[tabela] = todas.filter((l) => !achadas.includes(l));
      return achadas;
    };
    const q = {
      select: () => q, limit: () => q, order: () => q,
      insert: (v: Linha) => ((novo = v), q),
      update: (v: Linha) => ((mudanca = v), q),
      delete: () => ((excluir = true), q),
      eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), q),
      is: (c: string, v: unknown) => (filtros.push((l) => (l[c] ?? null) === v), q),
      in: (c: string, v: unknown[]) => (filtros.push((l) => v.includes(l[c])), q),
      maybeSingle: async () => ({ data: rodar()[0] ?? null, error: null }),
      single: async () => ({ data: rodar()[0], error: null }),
      then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: rodar(), error: null }).then(ok),
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const db = {} as Db;
const pedido = { programa: "Revit", versao: null, sistema: null, uso: null, tem_licenca: null, precisa_ate: null, responder_ate: "2026-12-28" } as const;
const pedir = (contactId: string, programa = "Revit") =>
  registrarPedido(falso(), db, { org: "o", userId: "atendente", contactId, demandaId: null, pedido: { ...pedido, programa }, requestId: "r" });
const dono = (n: number) => criarTarefa.mock.calls[n]![1].atribuirA;

beforeEach(() => {
  tabelas = { programas_config: [{ organization_id: "o", responsavel_id: "gestor" }], user_organizations: [{ organization_id: "o", user_id: "gestor" }] };
  criarTarefa.mockReset().mockResolvedValue({ ok: true, tarefa_id: "t" });
});

describe("pedidos de programa", () => {
  it("o mesmo programa soma na solicitação aberta; o mesmo cliente não repete nem cria outra tarefa", async () => {
    await pedir("ana");
    await pedir("bia", " révit ");
    expect((await pedir("ana")).ja_pedido).toBe(true);
    expect(tabelas.programa_solicitacoes).toHaveLength(1);
    expect(tabelas.programa_pedidos).toHaveLength(2);
    expect(criarTarefa).toHaveBeenCalledTimes(2);
    expect(dono(0)).toEqual({ usuario_id: "gestor" });
  });

  it("responsável que saiu da equipe: a tarefa fica com quem pediu", async () => {
    tabelas.user_organizations![0]!.revoked_at = "2026-12-01";
    await pedir("ana");
    expect(dono(0)).toEqual({ usuario_id: "atendente" });
  });

  it("sem a tarefa, o pedido e a solicitação nova são desfeitos", async () => {
    criarTarefa.mockResolvedValue({ ok: false, codigo: "falha" });
    await expect(pedir("ana")).rejects.toThrow();
    expect(tabelas.programa_pedidos).toEqual([]);
    expect(tabelas.programa_solicitacoes).toEqual([]);
  });

  it("responder conclui as tarefas, avisa quem pediu com prazo de hoje em diante, e só vale uma vez", async () => {
    await pedir("ana");
    tabelas.user_organizations!.push({ organization_id: "o", user_id: "atendente" });
    tabelas.crm_tasks = [{ id: "t", organization_id: "o", status: "pending" }];
    const responder = () =>
      responderSolicitacao(falso(), db, {
        org: "o", userId: "gestor", solicitacaoId: tabelas.programa_solicitacoes![0]!.id as string, hoje: "2026-12-30", requestId: "r",
        resposta: { resultado: "nao_conseguimos", motivo: "não roda", alternativa: null },
      });
    expect(await responder()).toEqual({ avisados: 1, sem_aviso: 0 });
    expect(tabelas.crm_tasks[0]!.status).toBe("done");
    expect(criarTarefa.mock.calls[1]![1]).toMatchObject({ atribuirA: { usuario_id: "atendente" }, venceEm: "2026-12-30T21:00:00.000Z" });
    expect(await responder()).toBeNull();
  });
});
