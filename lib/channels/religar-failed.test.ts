import { describe, expect, it } from "vitest";

import {
  CHAVE_DO_RELIGAR_FAILED,
  decidirReligarFailed,
  esperaDepoisDe,
  estadoDoReligarParaMetadata,
  lerEstadoDoReligar,
  limitesDoReligarFailed,
  type LimitesDoReligarFailed,
} from "./religar-failed";

const min = (n: number) => n * 60_000;
const LIMITES: LimitesDoReligarFailed = { ligado: true, esperaMs: min(2), intervaloMs: min(10), limite: 3 };
const AGORA = Date.parse("2026-12-14T04:30:00Z");
const nenhum = { tentativas: 0, ultimoReligarEm: null, esgotado: false };

describe("decidirReligarFailed — a queda de 14/12/2026", () => {
  it("⭐ FAILED há mais de 2 minutos, sem tentativa ainda: religa (a 1ª)", () => {
    expect(
      decidirReligarFailed({ status: "FAILED", msNoStatus: min(3), estado: nenhum, agoraMs: AGORA, limites: LIMITES }),
    ).toEqual({ acao: "religar", tentativas: 1 });
  });

  it("FAILED recém-gravado espera os 2 minutos; sem relógio, não decide", () => {
    expect(
      decidirReligarFailed({ status: "FAILED", msNoStatus: min(1), estado: nenhum, agoraMs: AGORA, limites: LIMITES }),
    ).toEqual({ acao: "aguardar", motivo: "espera" });
    expect(
      decidirReligarFailed({ status: "FAILED", msNoStatus: null, estado: nenhum, agoraMs: AGORA, limites: LIMITES }),
    ).toEqual({ acao: "aguardar", motivo: "sem_relogio" });
  });

  it("o espaçamento dobra: 10, 20 e 40 minutos depois de cada tentativa", () => {
    expect(esperaDepoisDe(1, min(10))).toBe(min(10));
    expect(esperaDepoisDe(2, min(10))).toBe(min(20));
    expect(esperaDepoisDe(3, min(10))).toBe(min(40));
    const depoisDaPrimeira = { tentativas: 1, ultimoReligarEm: AGORA - min(9), esgotado: false };
    expect(
      decidirReligarFailed({ status: "FAILED", msNoStatus: min(1), estado: depoisDaPrimeira, agoraMs: AGORA, limites: LIMITES }),
    ).toEqual({ acao: "aguardar", motivo: "intervalo" });
    const passou = { ...depoisDaPrimeira, ultimoReligarEm: AGORA - min(10) };
    expect(
      decidirReligarFailed({ status: "FAILED", msNoStatus: min(1), estado: passou, agoraMs: AGORA, limites: LIMITES }),
    ).toEqual({ acao: "religar", tentativas: 2 });
  });

  it("no teto, espera a janela da última tentativa e então declara o fim UMA vez", () => {
    const tres = { tentativas: 3, ultimoReligarEm: AGORA - min(30), esgotado: false };
    expect(
      decidirReligarFailed({ status: "FAILED", msNoStatus: min(1), estado: tres, agoraMs: AGORA, limites: LIMITES }),
    ).toEqual({ acao: "aguardar", motivo: "intervalo" });
    const vencida = { ...tres, ultimoReligarEm: AGORA - min(40) };
    expect(
      decidirReligarFailed({ status: "FAILED", msNoStatus: min(1), estado: vencida, agoraMs: AGORA, limites: LIMITES }),
    ).toEqual({ acao: "esgotado", tentativas: 3, avisarAgora: true });
    expect(
      decidirReligarFailed({
        status: "FAILED",
        msNoStatus: min(1),
        estado: { ...vencida, esgotado: true },
        agoraMs: AGORA,
        limites: LIMITES,
      }),
    ).toEqual({ acao: "aguardar", motivo: "esgotado" });
  });

  it.each(["WORKING", "STARTING", "STOPPED", "SCAN_QR_CODE", ""])("nunca religa %s por este caminho", (status) => {
    expect(
      decidirReligarFailed({ status, msNoStatus: min(60), estado: nenhum, agoraMs: AGORA, limites: LIMITES }).acao,
    ).toBe("aguardar");
  });

  it("canal desativado em Conexões e instalação com a chave desligada não religam", () => {
    expect(
      decidirReligarFailed({
        status: "FAILED",
        msNoStatus: min(60),
        estado: nenhum,
        agoraMs: AGORA,
        canalDesativado: true,
        limites: LIMITES,
      }),
    ).toEqual({ acao: "aguardar", motivo: "canal_desativado" });
    expect(
      decidirReligarFailed({
        status: "FAILED",
        msNoStatus: min(60),
        estado: nenhum,
        agoraMs: AGORA,
        limites: { ...LIMITES, ligado: false },
      }),
    ).toEqual({ acao: "aguardar", motivo: "desligado" });
  });
});

describe("limites e estado", () => {
  it("padrão: ligado, 2 min, 10 min, 3 tentativas; a variável desliga", () => {
    expect(limitesDoReligarFailed({})).toEqual({ ligado: true, esperaMs: min(2), intervaloMs: min(10), limite: 3 });
    expect(limitesDoReligarFailed({ WHATSAPP_RELIGAR_FAILED: "0" }).ligado).toBe(false);
    expect(limitesDoReligarFailed({ WHATSAPP_FAILED_LIMITE: "5", WHATSAPP_FAILED_INTERVALO_MS: "abc" })).toMatchObject({
      limite: 5,
      intervaloMs: min(10),
    });
  });

  it("o estado vai e volta do metadata; lixo vira estado inicial", () => {
    const estado = { tentativas: 2, ultimoReligarEm: AGORA, esgotado: false };
    expect(lerEstadoDoReligar({ [CHAVE_DO_RELIGAR_FAILED]: estadoDoReligarParaMetadata(estado) })).toEqual(estado);
    expect(lerEstadoDoReligar({ [CHAVE_DO_RELIGAR_FAILED]: "lixo" })).toEqual(nenhum);
    expect(lerEstadoDoReligar({ [CHAVE_DO_RELIGAR_FAILED]: { tentativas: 1, ultimo_religar_em: null } })).toEqual({
      tentativas: 1,
      ultimoReligarEm: null,
      esgotado: false,
    });
    expect(lerEstadoDoReligar(null)).toEqual(nenhum);
  });
});
