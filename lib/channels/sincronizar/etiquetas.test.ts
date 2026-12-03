import { describe, expect, it } from "vitest";

import { mesclarEtiquetas, sincronizarEtiquetasDoNumero, tipoDoChat } from "./etiquetas";

describe("mesclarEtiquetas", () => {
  it("troca só as que vieram do WhatsApp e mantém as criadas no CRM", () => {
    const r = mesclarEtiquetas(["VIP", "Novo cliente", "Pago"], ["Novo cliente", "Pago"], ["Pedido pronto"]);
    expect(r.tags).toEqual(["VIP", "Pedido pronto"]);
    expect(r.doWhatsapp).toEqual(["Pedido pronto"]);
  });

  it("etiqueta tirada no celular sai do CRM", () => {
    expect(mesclarEtiquetas(["VIP", "Pago"], ["Pago"], []).tags).toEqual(["VIP"]);
  });

  it("não duplica quando a equipe já tinha a mesma etiqueta (sem diferenciar maiúsculas)", () => {
    const r = mesclarEtiquetas(["vip"], [], ["VIP", "Novo"]);
    expect(r.tags).toEqual(["vip", "Novo"]);
  });

  it("ignora nomes vazios e repetidos vindos do WhatsApp", () => {
    expect(mesclarEtiquetas([], [], [" ", "A", "a"]).doWhatsapp).toEqual(["A"]);
  });
});

describe("tipoDoChat", () => {
  it("reconhece grupo, lid e telefone", () => {
    expect(tipoDoChat("1203630@g.us")).toEqual({ kind: "group", valor: "1203630@g.us" });
    expect(tipoDoChat("98765@lid")).toEqual({ kind: "lid", valor: "98765" });
    expect(tipoDoChat("5531999998888@c.us")).toEqual({ kind: "phone", valor: "+5531999998888" });
    expect(tipoDoChat("5531999998888@s.whatsapp.net").kind).toBe("phone");
    expect(tipoDoChat("status@broadcast").kind).toBe("unknown");
    expect(tipoDoChat("0@s.whatsapp.net").kind).toBe("unknown");
  });
});

/** Banco de mentira: só o que a sincronização do número lê e escreve. */
function bancoDeMentira(conversas: Record<string, { tags: string[]; etiquetas_do_whatsapp: string[]; group_chat_id?: string }>) {
  const escritas: Array<{ id: string; tags: string[] }> = [];
  function consulta(tabela: string) {
    const filtros: Record<string, unknown> = {};
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => ((filtros[c] = v), q),
      neq: (c: string, v: unknown) => ((filtros[`!${c}`] = v), q),
      in: () => q,
      is: () => q,
      order: () => q,
      limit: () => q,
      update: (valores: { tags: string[]; etiquetas_do_whatsapp: string[] }) => {
        filtros.__update = valores;
        return q;
      },
      maybeSingle: async () => {
        if (tabela === "conversations" && filtros.group_chat_id) {
          const id = Object.keys(conversas).find((k) => conversas[k]!.group_chat_id === filtros.group_chat_id);
          return { data: id ? { id } : null, error: null };
        }
        const c = conversas[filtros.id as string];
        return { data: c ? { tags: c.tags, etiquetas_do_whatsapp: c.etiquetas_do_whatsapp } : null, error: null };
      },
      then: (resolve: (v: unknown) => void) => {
        if (filtros.__update) {
          const v = filtros.__update as { tags: string[]; etiquetas_do_whatsapp: string[] };
          conversas[filtros.id as string]!.tags = v.tags;
          conversas[filtros.id as string]!.etiquetas_do_whatsapp = v.etiquetas_do_whatsapp;
          escritas.push({ id: filtros.id as string, tags: v.tags });
          return resolve({ error: null });
        }
        const ids = Object.keys(conversas).filter((k) => conversas[k]!.etiquetas_do_whatsapp.length > 0);
        return resolve({ data: ids.map((id) => ({ id })), error: null });
      },
    };
    return q;
  }
  return { admin: { from: consulta } as never, escritas };
}

describe("sincronizarEtiquetasDoNumero", () => {
  it("aplica as etiquetas por chat e limpa quem não tem mais nenhuma", async () => {
    const { admin, escritas } = bancoDeMentira({
      c1: { tags: ["Equipe"], etiquetas_do_whatsapp: [], group_chat_id: "1@g.us" },
      c2: { tags: ["Pago", "VIP"], etiquetas_do_whatsapp: ["Pago"], group_chat_id: "2@g.us" },
    });
    const canal = {
      listarEtiquetas: async () => [{ id: "1", nome: "Novo pedido" }],
      etiquetasDoChat: async () => [],
      chatsDaEtiqueta: async () => ["1@g.us", "9@g.us"],
    };
    const r = await sincronizarEtiquetasDoNumero(admin, canal, {
      organizationId: "org",
      channelSessionId: "sess",
      nomeNoCanal: "s",
    });
    expect(r).toEqual({ etiquetas: 1, chats: 2, conversasAtualizadas: 2, chatsSemConversa: 1 });
    expect(escritas).toEqual([
      { id: "c1", tags: ["Equipe", "Novo pedido"] },
      { id: "c2", tags: ["VIP"] },
    ]);
  });
});
