import { describe, expect, it } from "vitest";

import { carregarDestinatariosDaMensagem, restringirAoCanal } from "./destinatarios-da-mensagem";

/**
 * Permissão por canal (docs/specs/permissao-por-canal.md): o aviso de mensagem
 * de conexão restrita ou privada só vai a quem pode ver a conexão, e a leitura
 * da restrição falha FECHADA — quem chama cai para "todos" quando a leitura
 * lança, e numa conexão privada isso entregaria o trecho da mensagem a quem não
 * foi convidado.
 */
describe("restringirAoCanal", () => {
  it("conexão aberta (null): nada muda", () => {
    expect(restringirAoCanal({ tipo: "todos" }, null)).toEqual({ tipo: "todos" });
    expect(restringirAoCanal({ tipo: "restrito", userIds: ["a"] }, null)).toEqual({ tipo: "restrito", userIds: ["a"] });
  });

  it("⭐ 'todos' vira só quem pode ver", () => {
    expect(restringirAoCanal({ tipo: "todos" }, ["dono"])).toEqual({ tipo: "restrito", userIds: ["dono"] });
  });

  it("a lista decidida é recortada; ninguém sobrando vira 'ninguém'", () => {
    expect(restringirAoCanal({ tipo: "restrito", userIds: ["a", "admin"] }, ["a"])).toEqual({ tipo: "restrito", userIds: ["a"] });
    expect(restringirAoCanal({ tipo: "restrito", userIds: ["admin"] }, ["dono"])).toEqual({ tipo: "ninguem" });
    expect(restringirAoCanal({ tipo: "todos" }, [])).toEqual({ tipo: "ninguem" });
  });

  it("'ninguém' continua ninguém", () => {
    expect(restringirAoCanal({ tipo: "ninguem" }, ["dono"])).toEqual({ tipo: "ninguem" });
  });
});

/** Leitor falso: a conversa (com a conexão) e as respostas do RPC. */
function leitor(opts: { canal: string | null; podemVer?: string[] | null; erroDoRpc?: boolean; conversaQuebra?: boolean }) {
  let leituras = 0;
  return {
    rpc: async () => (opts.erroDoRpc ? { data: null, error: { message: "rede" } } : { data: opts.podemVer ?? null, error: null }),
    from: (tabela: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        maybeSingle: async () => {
          if (tabela !== "conversations") return { data: null, error: null };
          leituras++;
          // A 1ª leitura é a da conexão; a 2ª, a dos fatos da regra de sempre.
          if (leituras > 1 && opts.conversaQuebra) return { data: null, error: { message: "caiu" } };
          return {
            data: { channel_session_id: opts.canal, assigned_to_user_id: null, contact_id: null, is_group: true, status: "open" },
            error: null,
          };
        },
      };
      return q;
    },
  };
}

describe("carregarDestinatariosDaMensagem com a permissão por canal", () => {
  it("⭐ grupo (que seria 'todos') numa conexão privada avisa só quem pode ver", async () => {
    const r = await carregarDestinatariosDaMensagem(leitor({ canal: "c1", podemVer: ["dono"] }), "org", "conv");
    expect(r).toEqual({ tipo: "restrito", userIds: ["dono"] });
  });

  it("conexão aberta: a regra de sempre", async () => {
    const r = await carregarDestinatariosDaMensagem(leitor({ canal: "c1", podemVer: null }), "org", "conv");
    expect(r).toEqual({ tipo: "todos" });
  });

  it("⭐ sem saber quem pode ver, ninguém (nunca 'todos')", async () => {
    const r = await carregarDestinatariosDaMensagem(leitor({ canal: "c1", erroDoRpc: true }), "org", "conv");
    expect(r).toEqual({ tipo: "ninguem" });
  });

  it("⭐ a regra de sempre falhando numa conexão restrita avisa só quem pode ver, sem lançar", async () => {
    const r = await carregarDestinatariosDaMensagem(leitor({ canal: "c1", podemVer: ["dono"], conversaQuebra: true }), "org", "conv");
    expect(r).toEqual({ tipo: "restrito", userIds: ["dono"] });
  });

  it("a regra de sempre falhando numa conexão aberta continua lançando (quem chama decide)", async () => {
    await expect(
      carregarDestinatariosDaMensagem(leitor({ canal: "c1", podemVer: null, conversaQuebra: true }), "org", "conv"),
    ).rejects.toThrow("caiu");
  });
});
