import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { julgarAtualizacao } from "@/lib/inbox/atualizacao-da-lista";
import { getQueuePosition, getQueuePositions, getQueueStatus } from "@/lib/routing/queue";

/**
 * CONVERSA RESPONDIDA PELO CELULAR NÃO ESTÁ NA FILA.
 *
 * Pedido do dono (18/12/2026): parte do atendimento ainda é feita pelo celular,
 * fora do CRM. Quando a última fala é nossa, pelo celular, a conversa não está
 * esperando ninguém: sai da aba Fila (e da ordem "Esperando há mais tempo"), do
 * contador da aba e da posição que o cliente ouve. Volta sozinha quando o cliente
 * escreve de novo. A régua é `respondida_pelo_celular` (migration 9636).
 *
 * Sabotagem medida: tirar `soQuemAguardaResposta` de `_handler.ts` ou de
 * `lib/routing/queue.ts` deixa os casos ⭐ vermelhos.
 */

interface Chamada {
  tabela: string;
  metodo: string;
  args: unknown[];
}

function fakeSupabase() {
  const chamadas: Chamada[] = [];
  const client = {
    from: (tabela: string) => {
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") {
              return (ok: (v: unknown) => unknown) => ok({ data: [], error: null, count: 0 });
            }
            return (...args: unknown[]) => {
              chamadas.push({ tabela, metodo: String(prop), args });
              return proxy;
            };
          },
        },
      );
      return proxy;
    },
    rpc: async () => ({ data: null, error: null }),
  };
  return { client: client as never, chamadas };
}

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;

const FILTRO = "respondida_pelo_celular:false";

function filtrosDeConversa(c: Chamada[]): string[] {
  return c
    .filter((x) => x.tabela === "conversations" && x.metodo === "eq")
    .map((x) => x.args.join(":"));
}

async function listar(query: Record<string, unknown>) {
  const { client, chamadas } = fakeSupabase();
  await listConversationsHandler(client, ctx, { limit: 50, ...query } as never);
  return filtrosDeConversa(chamadas);
}

describe("a lista da Fila deixa de fora a conversa respondida pelo celular", () => {
  it("⭐ aba Fila (comando aguardando)", async () => {
    expect(await listar({ comando: ["aguardando"] })).toContain(FILTRO);
  });

  it("⭐ caminho legado da Fila (assigned_to=unassigned)", async () => {
    expect(await listar({ assigned_to: "unassigned" })).toContain(FILTRO);
  });

  it("CONTROLE: fora da Fila a conversa continua aparecendo (Todas, Minhas)", async () => {
    expect(await listar({})).not.toContain(FILTRO);
    expect(await listar({ assigned_to: "me" })).not.toContain(FILTRO);
    expect(await listar({ comando: ["humano"] })).not.toContain(FILTRO);
  });
});

describe("a posição e o resumo da fila usam a mesma régua", () => {
  it("⭐ getQueuePositions", async () => {
    const { client, chamadas } = fakeSupabase();
    await getQueuePositions(client, "org-1");
    expect(filtrosDeConversa(chamadas)).toContain(FILTRO);
  });

  it("⭐ getQueuePosition", async () => {
    const { client, chamadas } = fakeSupabase();
    await getQueuePosition(client, "org-1", null, new Date());
    expect(filtrosDeConversa(chamadas)).toContain(FILTRO);
  });

  it("⭐ getQueueStatus", async () => {
    const { client, chamadas } = fakeSupabase();
    await getQueueStatus(client, "org-1", new Date()).catch(() => undefined);
    expect(filtrosDeConversa(chamadas)).toContain(FILTRO);
  });
});

describe("o contador da aba Fila conta o mesmo que a aba mostra", () => {
  it("⭐ counts/route.ts passa as contagens da Fila por soQuemAguardaResposta", () => {
    const fonte = readFileSync(resolve(__dirname, "../../app/api/v1/conversations/counts/route.ts"), "utf-8");
    // As duas contagens da Fila: o badge e a contagem por fila de setor.
    expect(fonte.match(/soQuemAguardaResposta\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});

describe("tempo real: a resposta pelo celular tira a linha da Fila aberta na tela", () => {
  const naFila = {
    id: "c1",
    status: "open",
    assigned_to_user_id: null,
    is_group: false,
    last_inbound_at: "2026-12-18T10:00:00Z",
    respondida_pelo_celular_em: null,
  } as unknown as ConversationWithContact;

  it("⭐ chegou a resposta pelo celular → sai da Fila", () => {
    expect(
      julgarAtualizacao(naFila, { id: "c1", respondida_pelo_celular_em: "2026-12-18T10:05:00Z" }, { assigned_to: "unassigned" }),
    ).toBe("sai");
  });

  it("CONTROLE: fora da Fila a linha fica", () => {
    expect(
      julgarAtualizacao(naFila, { id: "c1", respondida_pelo_celular_em: "2026-12-18T10:05:00Z" }, {}),
    ).toBe("fica");
  });
});
