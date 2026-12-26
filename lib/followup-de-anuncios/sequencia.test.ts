import { describe, expect, it } from "vitest";

import type { MembroDosAvisos } from "@/lib/avisos-equipe/pendencias";
import { RelogioComercial } from "@/lib/horario-comercial/horario";

import { comNome, donosDaConversa, foraDoCombinado, prazos, prazosDepoisDoEnvio } from "./sequencia";

const util = { abre: "09:00", fecha: "19:00" };
const relogio = new RelogioComercial(
  { dias: [null, util, util, util, util, util, { abre: "09:00", fecha: "12:00" }], fecha_em_feriado: true, meta_minutos: 15 },
  "America/Sao_Paulo",
);
const t = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();

describe("prazos", () => {
  it("contam da última fala da equipe e passam para a abertura seguinte quando caem fora do horário", () => {
    // Quinta, 07/01/2027, 18:00 em São Paulo.
    const equipe = t("2027-01-07T21:00:00Z");
    expect(prazos(equipe, [4, 24, 48, 72], equipe + 60_000, relogio).map(iso)).toEqual([
      "2027-01-08T12:00:00.000Z", // 22:00 de quinta → sexta, 09:00
      "2027-01-08T21:00:00.000Z", // sexta, 18:00
      "2027-01-11T12:00:00.000Z", // sábado, 18:00 → segunda, 09:00
      "2027-01-11T12:00:00.000Z", // domingo → segunda, 09:00
    ]);
  });

  it("cliente calado há dias: a primeira vence agora e as outras mantêm a distância", () => {
    const agora = t("2027-01-12T15:00:00Z");
    expect(prazos(t("2027-01-04T15:00:00Z"), [24, 48, 72], agora, relogio).map(iso)).toEqual([
      "2027-01-12T15:00:00.000Z",
      "2027-01-13T15:00:00.000Z",
      "2027-01-14T15:00:00.000Z",
    ]);
  });

  it("sem horário comercial configurado, ficam no instante exato", () => {
    expect(prazos(t("2027-01-09T21:00:00Z"), [24], t("2027-01-09T21:00:00Z"), null).map(iso)).toEqual(["2027-01-10T21:00:00.000Z"]);
  });

  it("enviar atrasado empurra as próximas; enviar em dia não mexe", () => {
    const restantes = [{ id: "b", apos_horas: 48, vence_em: t("2027-01-12T15:00:00Z") }];
    expect(prazosDepoisDoEnvio({ apos_horas: 24, em: t("2027-01-13T15:00:00Z") }, restantes, relogio)).toEqual([
      { id: "b", vence_em: t("2027-01-14T15:00:00Z") },
    ]);
    expect(prazosDepoisDoEnvio({ apos_horas: 24, em: t("2027-01-11T14:00:00Z") }, restantes, relogio)).toEqual([]);
  });
});

describe("comNome", () => {
  it("usa o primeiro nome e se arruma sem ele", () => {
    expect(comNome("Oi, {nome}! Tudo bem?", "Carlos Silva")).toBe("Oi, Carlos! Tudo bem?");
    expect(comNome("Oi, {nome}! Tudo bem?", null)).toBe("Oi! Tudo bem?");
    expect(comNome("Oi, {nome}!", "https://x.com fulano")).toBe("Oi, httpsxcom!");
  });
});

describe("foraDoCombinado", () => {
  const fontes = ["Formatação: R$ 1.200,00. Site https://kobogo.com.br", "EQUIPE: fica R$ 350"];
  it("aceita preço e link que estão no playbook ou que a equipe já mandou", () => {
    expect(foraDoCombinado(["São R$ 1.200,00, veja https://kobogo.com.br.", "R$ 350,00"], fontes)).toBeNull();
  });
  it("recusa preço inventado e link estranho", () => {
    expect(foraDoCombinado(["Faço por R$ 99"], fontes)).toBe("preco");
    expect(foraDoCombinado(["Clique em www.golpe.com"], fontes)).toBe("link");
  });
  it.each(["Sai por 99 reais", "BRL 99", "Fica em 2 mil reais", "noventa reais", "10% de desconto", "vinte por cento", "em 12x"])("recusa o valor em outra grafia: %s", (m) => {
    expect(foraDoCombinado([m], fontes)).toBe("preco");
  });
  it.each(["Veja golpe.com", "bit.ly/abc", "wa.me/5562999", "https://kobogo.com.br.golpe.com", "https://kobogo.com.br/outra"])("recusa o link em outra grafia: %s", (m) => {
    expect(foraDoCombinado([m], fontes)).toBe("link");
  });
  it("a mesma informação em outra grafia passa, e conversa comum também", () => {
    expect(foraDoCombinado(["Fica 350 reais", "1,2 mil reais", "KOBOGO.com.br", "www.kobogo.com.br/"], fontes)).toBeNull();
    expect(foraDoCombinado(["Oi! Você precisa do notebook para trabalhar? São 2 dias, com resultados reais.", "Posso ver às 15h, dia 10."], fontes)).toBeNull();
  });
});

describe("donosDaConversa", () => {
  const pessoa = (p: Partial<MembroDosAvisos>): MembroDosAvisos => ({
    id: "ana", nome: "Ana", telefone: "+55", user_id: "u-ana", gestor: false, recebe_pendencias: false, conexoes: ["canal"], ...p,
  });
  const equipe = [pessoa({}), pessoa({ id: "gil", nome: "Gil", user_id: null, gestor: true, conexoes: [] })];
  const c = (assigned: string | null, canal: string | null) => ({ assigned_to_user_id: assigned, assigned_to_user_name: "Bia", channel_session_id: canal });

  it("responsável marcado, depois a conexão, depois o gestor", () => {
    expect(donosDaConversa(c("u-bia", "canal"), equipe)).toEqual([{ chave: "u:u-bia", nome: "Bia" }]);
    expect(donosDaConversa(c("u-ana", "outro"), equipe)).toEqual([{ chave: "u:u-ana", nome: "Ana" }]);
    expect(donosDaConversa(c(null, "canal"), equipe)).toEqual([{ chave: "u:u-ana", nome: "Ana" }]);
    expect(donosDaConversa(c(null, "outro"), equipe)).toEqual([{ chave: "m:gil", nome: "Gil" }]);
    expect(donosDaConversa(c(null, "outro"), [])).toEqual([{ chave: "ninguem", nome: "Sem responsável" }]);
  });
});
