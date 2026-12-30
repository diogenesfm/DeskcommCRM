import { describe, expect, it } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";
import {
  ABERTURAS_PARA_AVISAR,
  FORMATO_DO_TOKEN,
  decidirAbertura,
  ehRoboDePrevia,
  hashDoToken,
  novoTokenDoLink,
  resumoDoVisitante,
  urlDoLink,
} from "./link-rastreado";

describe("token do link rastreado da proposta", () => {
  it("gera token na forma que o proxy deixa passar, e guarda só o hash", () => {
    const { token, hash } = novoTokenDoLink();
    expect(token).toMatch(FORMATO_DO_TOKEN);
    expect(isPublicPath(`/p/${token}`)).toBe(true);
    expect(hash).toBe(hashDoToken(token));
    expect(hash).not.toContain(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("dois envios nunca repetem o token", () => {
    expect(novoTokenDoLink().token).not.toBe(novoTokenDoLink().token);
  });

  it("monta a URL sem barra dobrada", () => {
    expect(urlDoLink("https://crm.exemplo.com.br/", "prp_x")).toBe("https://crm.exemplo.com.br/p/prp_x");
  });
});

describe("visitante e robôs de pré-visualização", () => {
  it("o resumo do visitante não leva o IP e é estável para a mesma pessoa", () => {
    const a = resumoDoVisitante("segredo-da-instalacao", "200.100.50.25", "Mozilla/5.0 (iPhone)");
    expect(a).toBe(resumoDoVisitante("segredo-da-instalacao", "200.100.50.25", "Mozilla/5.0 (iPhone)"));
    expect(a).not.toContain("200.100");
    expect(a).not.toBe(resumoDoVisitante("segredo-da-instalacao", "200.100.50.26", "Mozilla/5.0 (iPhone)"));
    expect(a).not.toBe(resumoDoVisitante("outro-segredo", "200.100.50.25", "Mozilla/5.0 (iPhone)"));
  });

  it("a prévia do WhatsApp, do Facebook e do Telegram não conta como abertura", () => {
    expect(ehRoboDePrevia("WhatsApp/2.23.20.0 A")).toBe(true);
    expect(ehRoboDePrevia("facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)")).toBe(true);
    expect(ehRoboDePrevia("TelegramBot (like TwitterBot)")).toBe(true);
    expect(ehRoboDePrevia("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(true);
    expect(ehRoboDePrevia(null)).toBe(true);
    expect(ehRoboDePrevia("")).toBe(true);
  });

  it("navegador de celular e de computador contam", () => {
    expect(ehRoboDePrevia(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    )).toBe(false);
    expect(ehRoboDePrevia(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    )).toBe(false);
  });
});

describe("decisão da abertura", () => {
  it("repetição da mesma visita não faz nada", () => {
    expect(decidirAbertura({ contou: false, total: 5, recentes: 3, avisoAberto: false }))
      .toEqual({ registrarPrimeira: false, avisarDono: false });
  });

  it("a primeira abertura vai para a linha do tempo, sem aviso", () => {
    expect(decidirAbertura({ contou: true, total: 1, recentes: 1, avisoAberto: false }))
      .toEqual({ registrarPrimeira: true, avisarDono: false });
  });

  it(`a abertura número ${ABERTURAS_PARA_AVISAR} em 48 horas avisa o dono, uma vez`, () => {
    expect(decidirAbertura({ contou: true, total: 3, recentes: 3, avisoAberto: false }).avisarDono).toBe(true);
    expect(decidirAbertura({ contou: true, total: 3, recentes: 3, avisoAberto: true }).avisarDono).toBe(false);
    expect(decidirAbertura({ contou: true, total: 4, recentes: 4, avisoAberto: false }).avisarDono).toBe(false);
    expect(decidirAbertura({ contou: true, total: 9, recentes: 2, avisoAberto: false }).avisarDono).toBe(false);
  });
});
