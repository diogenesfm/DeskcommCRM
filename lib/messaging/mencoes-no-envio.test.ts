import { describe, expect, it } from "vitest";

import { corpoComMencoesDeGrupo, enderecosMencionados, idDaMencaoDeGrupo } from "./mencoes-no-envio";
import { textoComMencoesResolvidas } from "./mencoes-de-grupo";

const ana = { id: idDaMencaoDeGrupo("75235009282237@lid"), nome: "Ana Lima" };
const beto = { id: idDaMencaoDeGrupo("5571999990000@c.us"), nome: "Beto" };

describe("marcar gente no grupo", () => {
  it("troca o nome pelo identificador e devolve a lista", () => {
    const r = corpoComMencoesDeGrupo("Oi @Ana Lima e @Beto, tudo bem?", [ana, beto]);
    expect(r.body).toBe("Oi @75235009282237 e @5571999990000, tudo bem?");
    expect(r.mentions).toEqual([
      { name: "Ana Lima", lid: "75235009282237", phone: null },
      { name: "Beto", lid: null, phone: "+5571999990000" },
    ]);
    expect(enderecosMencionados(r.body, r.mentions)).toEqual(["75235009282237@lid", "5571999990000@c.us"]);
    expect(textoComMencoesResolvidas(r.body, r.mentions)).toBe("Oi @Ana Lima e @Beto, tudo bem?");
  });

  it("menção de atendente (nota interna) não vira token na mensagem", () => {
    const r = corpoComMencoesDeGrupo("Oi @Carla", [{ id: "2f9c0000-0000-4000-8000-000000000000", nome: "Carla" }]);
    expect(r).toEqual({ body: "Oi @Carla", mentions: [] });
  });

  it("quem não está no texto não é marcado", () => {
    expect(enderecosMencionados("Oi", [{ name: "Ana", lid: "75235009282237", phone: null }])).toEqual([]);
  });
});
