import { describe, expect, it } from "vitest";

import { anexosDaLinha, colunasDosAnexos, indiceComLegenda, MAX_ANEXOS } from "./anexos";
import { anexosDoCorpo, criarAgendamentoSchema, motivoDoConteudoInvalido, type MidiaDoAgendamento } from "./schema";

const anexo = (nome: string, tipo: MidiaDoAgendamento["tipo"] = "image"): MidiaDoAgendamento => ({
  path: `org/avisos/${nome}`,
  tipo,
  mime: "x/y",
  nome,
  tamanho: 10,
});
const corpo = {
  conversation_id: "11111111-1111-4111-8111-111111111111",
  body: "oi",
  inicio_local: "2027-01-01T10:00",
  tz: "America/Sao_Paulo",
};

describe("vários anexos na mensagem agendada", () => {
  it("o que vai para o banco volta igual, na mesma ordem", () => {
    const lista = [anexo("a"), anexo("b", "document"), anexo("c", "video")];
    expect(anexosDaLinha(colunasDosAnexos(lista))).toEqual(lista);
    expect(colunasDosAnexos([])).toMatchObject({ midia_path: null, midia_tipo: null, anexos_extras: [] });
  });

  it("linha antiga, sem a coluna nova, continua com o anexo dela", () => {
    expect(anexosDaLinha({ midia_path: "org/avisos/a", midia_tipo: "image", midia_mime: "image/png" })).toHaveLength(1);
    expect(anexosDaLinha({ midia_path: null })).toEqual([]);
  });

  it("o texto acompanha o primeiro anexo que aceita legenda", () => {
    expect(indiceComLegenda([anexo("v", "audio"), anexo("a")])).toBe(1);
    expect(indiceComLegenda([anexo("v", "audio")])).toBe(-1);
  });

  it("texto só com áudios se perderia: recusado; com um arquivo junto, vale", () => {
    expect(motivoDoConteudoInvalido("oi", [anexo("v", "audio")])).toBe("audio_sem_texto");
    expect(motivoDoConteudoInvalido("oi", [anexo("v", "audio"), anexo("a")])).toBeNull();
    expect(motivoDoConteudoInvalido("", [])).toBe("mensagem_vazia");
    expect(motivoDoConteudoInvalido("", [anexo("a")])).toBeNull();
  });

  it("o corpo aceita a lista nova e o anexo único da tela antiga; passa do teto, recusa", () => {
    const lido = (extra: object) => criarAgendamentoSchema.safeParse({ ...corpo, ...extra });
    expect(anexosDoCorpo(lido({ midias: [anexo("a"), anexo("b")] }).data!)).toHaveLength(2);
    expect(anexosDoCorpo(lido({ midia: anexo("a") }).data!)).toEqual([anexo("a")]);
    expect(anexosDoCorpo(lido({ midia: null }).data!)).toEqual([]);
    expect(anexosDoCorpo(lido({}).data!)).toBeUndefined();
    expect(lido({ midias: Array.from({ length: MAX_ANEXOS + 1 }, (_, i) => anexo(String(i))) }).success).toBe(false);
  });
});
