import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const viaAdmin = vi.hoisted(() => new Set<string>());
const desativados = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/channels/acesso-ao-canal", () => ({
  acessoAoCanal: async (_s: unknown, _o: string, canal: string) => ({
    can_view: canal !== "vedada",
    via_admin: viaAdmin.has(canal),
  }),
}));
vi.mock("@/lib/channels/desativado", () => ({ idsDosCanaisDesativados: async () => desativados }));

import { buscarMensagens } from "./buscar-mensagens";

const EU = "u-1";

function linha(n: number, extra: { canal?: string; pessoalDe?: string | null } = {}) {
  return {
    id: `m-${n}`,
    conversation_id: `c-${n}`,
    sent_at: new Date(Date.UTC(2026, 0, 1) - n * 1000).toISOString(),
    direction: "inbound",
    body: `boleto ${n}`,
    canal: extra.canal ?? "canal",
    conversations: {
      contacts: {
        name: `Cliente ${n}`,
        display_name: null,
        phone_number: "+5562999990000",
        is_personal: extra.pessoalDe !== undefined,
        personal_owner_user_id: extra.pessoalDe ?? null,
      },
    },
  };
}
type Linha = ReturnType<typeof linha>;

/** `todas` é o que existe; `visiveis`, o que a RLS deixa a sessão ler. */
function montar(todas: Linha[], visiveis: Linha[] = todas) {
  const rpc = vi.fn(async (_f: string, a: { p_antes_id: string | null; p_limite: number; p_canais: string[] | null }) => {
    const doCorte = todas.filter((l) => !a.p_canais || a.p_canais.includes(l.canal));
    const de = a.p_antes_id ? doCorte.findIndex((l) => l.id === a.p_antes_id) + 1 : 0;
    return {
      data: doCorte.slice(de, de + a.p_limite).map((l) => ({ message_id: l.id, sent_at: l.sent_at })),
      error: null,
    };
  });
  const canais = [...new Set(todas.map((l) => l.canal))].map((id) => ({ id }));
  const admin = { rpc, from: () => ({ select: () => ({ eq: async () => ({ data: canais, error: null }) }) }) };
  const sessao = {
    from: () => ({
      select: () => ({
        eq: () => ({
          // Ordem trocada de propósito: o banco não promete a ordem do `in`.
          in: async (_c: string, ids: string[]) => ({
            data: visiveis.filter((l) => ids.includes(l.id)).reverse(),
            error: null,
          }),
        }),
      }),
    }),
  };
  const buscar = (extra: { termo?: string; conversaId?: string; limite?: number } = {}) =>
    buscarMensagens({
      sessao: sessao as unknown as SupabaseClient,
      admin: admin as unknown as SupabaseClient,
      organizationId: "org",
      actor: { type: "user", id: EU, role: "agent" },
      termo: extra.termo ?? "boleto",
      conversaId: extra.conversaId,
      limite: extra.limite ?? 30,
    });
  return { rpc, buscar };
}

const ids = (r: { itens: { id: string }[] }) => r.itens.map((i) => i.id);

describe("buscarMensagens", () => {
  beforeEach(() => {
    viaAdmin.clear();
    desativados.length = 0;
  });

  it("devolve do mais novo para o mais antigo, com o nome do contato", async () => {
    const r = await montar([linha(1), linha(2)]).buscar();
    expect(ids(r)).toEqual(["m-1", "m-2"]);
    expect(r.itens[0]).toMatchObject({ conversation_id: "c-1", contato: "Cliente 1", body: "boleto 1" });
    expect(r.tem_mais).toBe(false);
  });

  it("o que a sessão não pode ler não sai, e a busca continua no lote seguinte", async () => {
    const todas = Array.from({ length: 150 }, (_, i) => linha(i));
    const { rpc, buscar } = montar(todas, todas.slice(120));
    const r = await buscar({ limite: 5 });
    expect(ids(r)).toEqual(["m-120", "m-121", "m-122", "m-123", "m-124"]);
    expect(r.tem_mais).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("desiste depois do teto de lotes, em vez de varrer o histórico inteiro", async () => {
    const { rpc, buscar } = montar(Array.from({ length: 1500 }, (_, i) => linha(i)), []);
    expect(await buscar()).toEqual({ itens: [], tem_mais: true });
    expect(rpc).toHaveBeenCalledTimes(10);
  });

  it("pessoal de outra pessoa fica de fora; o meu aparece", async () => {
    const r = await montar([linha(1, { pessoalDe: "outra" }), linha(2, { pessoalDe: EU })]).buscar();
    expect(ids(r)).toEqual(["m-2"]);
  });

  it("busca geral: conexão privada sem convite, vedada e desativada ficam de fora", async () => {
    viaAdmin.add("privada");
    desativados.push("desligada");
    const todas = [linha(1, { canal: "privada" }), linha(2, { canal: "desligada" }), linha(3), linha(4, { canal: "vedada" })];
    expect(ids(await montar(todas).buscar())).toEqual(["m-3"]);
    // Só o que está fora do alcance: nem "há mais" pode denunciar que existe.
    expect(await montar(todas.slice(0, 2)).buscar()).toEqual({ itens: [], tem_mais: false });
    // Dentro da conversa a pessoa já a abriu: a busca responde.
    expect(ids(await montar(todas).buscar({ conversaId: "c-1" }))).toEqual(["m-1", "m-2", "m-3", "m-4"]);
  });

  it("termo curto não vai ao banco", async () => {
    const { rpc, buscar } = montar([linha(1)]);
    expect(await buscar({ termo: "a" })).toEqual({ itens: [], tem_mais: false });
    expect(rpc).not.toHaveBeenCalled();
  });
});
