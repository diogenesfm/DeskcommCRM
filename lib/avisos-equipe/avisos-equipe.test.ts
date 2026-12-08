import { describe, expect, it } from "vitest";
import { aplicarMarcador, trechosDoWhatsapp } from "@/lib/avisos-equipe/formatacao";
import { campoRepetido, membroDaEquipeSchema, telefoneDaEquipe } from "@/lib/avisos-equipe/equipe";
import {
  caminhoNaConversa,
  criarAvisoSchema,
  inicioDeslocado,
  iniciosDoLote,
  midiaDaEmpresa,
  personalizar,
} from "@/lib/avisos-equipe/lote";

const ORG = "11111111-1111-4111-8111-111111111111";
const M1 = "22222222-2222-4222-8222-222222222222";

const base = {
  membros: [M1],
  body: "Bom dia, {nome}! 👋",
  recorrencia: "nenhuma" as const,
  inicio_local: "2026-12-03T08:00",
  tz: "America/Sao_Paulo",
};

describe("telefone da equipe", () => {
  it("aceita o jeito que a pessoa escreve e devolve E.164", () => {
    expect(telefoneDaEquipe("(62) 9 8189-3454")).toBe("+5562981893454");
    expect(telefoneDaEquipe("+55 62 98189-3454")).toBe("+5562981893454");
  });
  it("recusa o que não é discável", () => {
    expect(telefoneDaEquipe("1234")).toBeNull();
    expect(telefoneDaEquipe("abc")).toBeNull();
  });
  it("o cadastro valida apelido do Quadro", () => {
    expect(membroDaEquipeSchema.safeParse({ nome: "Ana", telefone: "62981893454", apelido: "Ana" }).data?.apelido).toBe("ana");
    expect(membroDaEquipeSchema.safeParse({ nome: "Ana", telefone: "62981893454", apelido: "ana luiza" }).success).toBe(false);
  });
  it("reconhece o índice que repetiu", () => {
    expect(campoRepetido('duplicate key value violates unique constraint "equipe_avisos_telefone_unico"')).toBe("telefone");
    expect(campoRepetido("outro erro")).toBeNull();
  });
});

describe("aviso em lote", () => {
  it("personaliza com o primeiro nome", () => {
    expect(personalizar("Oi {nome}, {NOME}", "Ana Luiza Souza")).toBe("Oi Ana, Ana");
  });
  it("espaça um minuto por pessoa, na hora de parede, virando o dia", () => {
    expect(iniciosDoLote("2026-12-03T23:58", 3, () => 0)).toEqual(["2026-12-03T23:58", "2026-12-03T23:59", "2026-12-04T00:00"]);
    // O sorteio acrescenta de 0 a 2 minutos ao minuto mínimo: o ritmo não é fixo.
    expect(iniciosDoLote("2026-12-03T09:00", 3, () => 0.99)).toEqual(["2026-12-03T09:00", "2026-12-03T09:03", "2026-12-03T09:06"]);
    expect(inicioDeslocado("2026-12-31T23:59", 1)).toBe("2027-01-01T00:00");
  });
  it("exige texto ou anexo", () => {
    expect(criarAvisoSchema.safeParse({ ...base, body: "" }).success).toBe(false);
    const soImagem = criarAvisoSchema.safeParse({
      ...base,
      body: "",
      midia: { path: `${ORG}/avisos/a.jpg`, tipo: "image", mime: "image/jpeg", tamanho: 10 },
    });
    expect(soImagem.success).toBe(true);
  });
  it("áudio sai como voz e não aceita texto junto", () => {
    const r = criarAvisoSchema.safeParse({
      ...base,
      midia: { path: `${ORG}/avisos/a.ogg`, tipo: "audio", mime: "audio/ogg", tamanho: 10, como_voz: true },
    });
    expect(r.success).toBe(false);
  });
  it("o anexo precisa ser da pasta de avisos da empresa", () => {
    expect(midiaDaEmpresa(`${ORG}/avisos/a.jpg`, ORG)).toBe(true);
    expect(midiaDaEmpresa(`${ORG}/outra/a.jpg`, ORG)).toBe(false);
    expect(midiaDaEmpresa(`${ORG}/avisos/../x/a.jpg`, ORG)).toBe(false);
    expect(midiaDaEmpresa(`33333333-3333-4333-8333-333333333333/avisos/a.jpg`, ORG)).toBe(false);
  });
  it("a cópia na conversa tem nome determinístico e extensão limpa", () => {
    expect(caminhoNaConversa(ORG, "c1", "m1", `${ORG}/avisos/x.JPG`)).toBe(`${ORG}/c1/out-aviso-m1.jpg`);
    expect(caminhoNaConversa(ORG, "c1", "m1", `${ORG}/avisos/x`)).toBe(`${ORG}/c1/out-aviso-m1.bin`);
  });
});

describe("formatação do WhatsApp na prévia", () => {
  it("marca negrito, itálico, riscado e monoespaçado", () => {
    expect(trechosDoWhatsapp("*Bom* _dia_ ~não~ ```cod```")).toEqual([
      { texto: "Bom", estilos: ["negrito"] },
      { texto: " ", estilos: [] },
      { texto: "dia", estilos: ["italico"] },
      { texto: " ", estilos: [] },
      { texto: "não", estilos: ["riscado"] },
      { texto: " ", estilos: [] },
      { texto: "cod", estilos: ["mono"] },
    ]);
  });
  it("aninha e respeita o meio da palavra", () => {
    expect(trechosDoWhatsapp("*_ok_*")).toEqual([{ texto: "ok", estilos: ["negrito", "italico"] }]);
    expect(trechosDoWhatsapp("2*3*4")).toEqual([{ texto: "2*3*4", estilos: [] }]);
    expect(trechosDoWhatsapp("* solto *")).toEqual([{ texto: "* solto *", estilos: [] }]);
  });
  it("não atravessa linha", () => {
    expect(trechosDoWhatsapp("*a\nb*")).toEqual([{ texto: "*a\nb*", estilos: [] }]);
  });
  it("os botões envolvem a seleção", () => {
    expect(aplicarMarcador("bom dia", 0, 3, "*")).toEqual({ texto: "*bom* dia", cursor: 5 });
    expect(aplicarMarcador("bom", 3, 3, "_")).toEqual({ texto: "bom__", cursor: 4 });
  });
});

import { montarPedido, paraFormatacaoDoWhatsapp, pedidoDeRascunhoSchema } from "@/lib/avisos-equipe/rascunho-com-claude";

describe("gerar com o Claude", () => {
  it("o pedido leva nome, função e empresa, nunca telefone", () => {
    const p = montarPedido("lembrar da reunião", "direto", [{ nome: "Ana Luiza", funcao: "Recepção", empresa: "Elementus" }]);
    expect(p).toContain("Ana Luiza, Recepção (Elementus)");
    expect(p).toContain("direto e curto");
    expect(p).not.toMatch(/\+55/);
  });
  it("Markdown vira a marcação do WhatsApp", () => {
    expect(paraFormatacaoDoWhatsapp("## Reunião\n**amanhã** às __9h__")).toBe("*Reunião*\n*amanhã* às _9h_");
  });
  it("pedido muito curto é recusado e o tom tem padrão", () => {
    expect(pedidoDeRascunhoSchema.safeParse({ pedido: "a" }).success).toBe(false);
    expect(pedidoDeRascunhoSchema.parse({ pedido: "lembrar da reunião" }).tom).toBe("cordial");
  });
});
