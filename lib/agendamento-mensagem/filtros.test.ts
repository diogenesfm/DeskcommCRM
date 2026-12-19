import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { filtrosDaConsulta, listarAgendamentosVisiveis, type FiltrosDaLista } from "./lista";

const CANAL = "11111111-1111-4111-8111-111111111111";
const PESSOA = "22222222-2222-4222-8222-222222222222";
const params = (q: Record<string, string>) => ({ get: (nome: string) => q[nome] ?? null });

/** Registra a consulta pedida ao PostgREST, na ordem. */
function sessaoQueAnota() {
  const pedidos: string[] = [];
  const anota =
    (nome: string) =>
    (...args: unknown[]) => {
      pedidos.push(`${nome} ${args.map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a))).join(" ")}`);
      return consulta;
    };
  const consulta: Record<string, unknown> = {
    select: () => consulta,
    range: async () => ({ data: [], error: null, count: 0 }),
  };
  for (const m of ["eq", "neq", "gte", "lt", "or", "not", "order"]) consulta[m] = anota(m);
  return { sessao: { from: () => consulta } as unknown as SupabaseClient, pedidos };
}

async function pedidosCom(filtros?: FiltrosDaLista) {
  const { sessao, pedidos } = sessaoQueAnota();
  await listarAgendamentosVisiveis(sessao, { organizationId: "org-1", limite: 20, deslocamento: 0, filtros });
  return pedidos;
}

describe("filtrosDaConsulta", () => {
  it("sem filtro no pedido, nenhum filtro vale (a lista do popup segue igual)", () => {
    expect(filtrosDaConsulta(params({}))).toEqual({ ok: true, filtros: {} });
  });

  it("lê situação, período, canal e quem agendou", () => {
    const r = filtrosDaConsulta(
      params({ situacao: "falhou", de: "2026-12-18T03:00:00.000Z", ate: "2026-12-19T03:00:00.000Z", canal: CANAL, atendente: PESSOA }),
    );
    expect(r).toEqual({
      ok: true,
      filtros: { situacao: "falhou", de: "2026-12-18T03:00:00.000Z", ate: "2026-12-19T03:00:00.000Z", canal: CANAL, atendente: PESSOA },
    });
  });

  it("valor inválido é recusado, e não ignorado: ignorar mostraria uma lista que não é a pedida", () => {
    expect(filtrosDaConsulta(params({ situacao: "qualquer" })).ok).toBe(false);
    expect(filtrosDaConsulta(params({ canal: "1,status.eq.x" })).ok).toBe(false);
    expect(filtrosDaConsulta(params({ atendente: "eu" })).ok).toBe(false);
    expect(filtrosDaConsulta(params({ de: "ontem" })).ok).toBe(false);
  });
});

describe("listarAgendamentosVisiveis com filtros", () => {
  it("a empresa entra em toda consulta", async () => {
    for (const situacao of ["agendada", "enviada", "falhou", "cancelada", "todas"] as const) {
      expect(await pedidosCom({ situacao })).toContain("eq organization_id org-1");
    }
  });

  it("agendadas: só as pendentes, a próxima a sair primeiro", async () => {
    const p = await pedidosCom({ situacao: "agendada" });
    expect(p).toContain("eq status agendada");
    expect(p).toContain('order scheduled_at {"ascending":true}');
  });

  it("enviadas: encaminhadas cuja mensagem não falhou", async () => {
    const p = await pedidosCom({ situacao: "enviada" });
    expect(p).toContain("eq status encaminhada");
    expect(p).toContain("neq mensagem.status failed");
    expect(p).toContain("not mensagem is null");
    expect(p).toContain('order scheduled_at {"ascending":false}');
  });

  it("com falha: a que falhou no encaminhamento e a mensagem que falhou depois", async () => {
    const p = await pedidosCom({ situacao: "falhou" });
    expect(p).toContain("eq mensagem.status failed");
    expect(p).toContain("or status.eq.falhou,mensagem.not.is.null");
  });

  it("período inclui o início e exclui o fim; canal e autor são exatos", async () => {
    const p = await pedidosCom({ de: "A", ate: "B", canal: CANAL, atendente: PESSOA });
    expect(p).toEqual(
      expect.arrayContaining([
        "gte scheduled_at A",
        "lt scheduled_at B",
        `eq channel_session_id ${CANAL}`,
        `eq created_by_user_id ${PESSOA}`,
      ]),
    );
  });

  it("sem filtros e em 'todas', não filtra situação nem autor", async () => {
    for (const p of [await pedidosCom(), await pedidosCom({ situacao: "todas" })]) {
      expect(p.filter((x) => !x.startsWith("order"))).toEqual(["eq organization_id org-1"]);
    }
  });
});
