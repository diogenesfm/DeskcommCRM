import { describe, expect, it } from "vitest";

import { configDaCaptura, configDosEventos, configDosParceiros, tokenConfere } from "@/lib/integracoes/parceiros/config";
import {
  dataComFuso,
  dentroDoHorarioDeEnvio,
  esperaDaTentativa,
  extrairCodigoDeIndicacao,
  normalizarTelefoneDoPedido,
  primeiroNome,
  proximaAbertura,
  telefoneParaOParceiros,
} from "@/lib/integracoes/parceiros/regras";

describe("telefone do pedido", () => {
  it("aceita DDD + número, com ou sem máscara e com o 55 na frente", () => {
    expect(normalizarTelefoneDoPedido("62999990000")).toBe("62999990000");
    expect(normalizarTelefoneDoPedido("(62) 9 9999-0000")).toBe("62999990000");
    expect(normalizarTelefoneDoPedido("5562999990000")).toBe("62999990000");
    expect(normalizarTelefoneDoPedido("6232120000")).toBe("6232120000");
  });
  it("recusa o que não é telefone brasileiro", () => {
    expect(normalizarTelefoneDoPedido("999990000")).toBeNull();
    expect(normalizarTelefoneDoPedido("0699999000")).toBeNull();
    expect(normalizarTelefoneDoPedido("62899990000")).toBeNull();
    expect(normalizarTelefoneDoPedido("abc")).toBeNull();
  });
  it("volta do formato do CRM para o do Parceiros", () => {
    expect(telefoneParaOParceiros("+5562999990000")).toBe("62999990000");
    expect(telefoneParaOParceiros(null)).toBeNull();
  });
});

describe("horário de envio (8h às 21h, Brasília)", () => {
  it("abre às 8h e fecha às 21h", () => {
    expect(dentroDoHorarioDeEnvio(new Date("2026-12-03T07:59:00-03:00"))).toBe(false);
    expect(dentroDoHorarioDeEnvio(new Date("2026-12-03T08:00:00-03:00"))).toBe(true);
    expect(dentroDoHorarioDeEnvio(new Date("2026-12-03T20:59:00-03:00"))).toBe(true);
    expect(dentroDoHorarioDeEnvio(new Date("2026-12-03T21:00:00-03:00"))).toBe(false);
  });
  it("a próxima abertura é hoje de madrugada e amanhã à noite", () => {
    expect(proximaAbertura(new Date("2026-12-03T05:00:00-03:00")).toISOString()).toBe("2026-12-03T11:00:00.000Z");
    expect(proximaAbertura(new Date("2026-12-03T22:30:00-03:00")).toISOString()).toBe("2026-12-04T11:00:00.000Z");
    // 23h30 em Brasília já é dia 4 em UTC: a abertura continua sendo dia 4.
    expect(proximaAbertura(new Date("2026-12-04T02:30:00Z")).toISOString()).toBe("2026-12-04T11:00:00.000Z");
  });
});

describe("código de indicação na primeira mensagem", () => {
  it("lê parceiro, paciente e voucher", () => {
    expect(extrairCodigoDeIndicacao("Olá, vim pela indicação UBR-001")).toEqual({ tipo: "parceiro", codigo: "UBR-001" });
    expect(extrairCodigoDeIndicacao("Meu código é PAC-7KQ2M, quero agendar")).toEqual({
      tipo: "paciente",
      codigo: "PAC-7KQ2M",
    });
    expect(extrairCodigoDeIndicacao("Tenho o voucher ELX-SN3TEV")).toEqual({ tipo: "voucher", codigo: "ELX-SN3TEV" });
    // Voucher só de dígitos não vira código de parceiro (AAA-000).
    expect(extrairCodigoDeIndicacao("voucher elx-123456")).toEqual({ tipo: "voucher", codigo: "ELX-123456" });
    expect(extrairCodigoDeIndicacao("indicação OUT-001")).toEqual({ tipo: "parceiro", codigo: "OUT-001" });
  });
  it("aceita minúsculas e devolve em maiúsculas", () => {
    expect(extrairCodigoDeIndicacao("indicação ubr-001")).toEqual({ tipo: "parceiro", codigo: "UBR-001" });
  });
  it("paciente e voucher têm prioridade sobre o formato de parceiro", () => {
    expect(extrairCodigoDeIndicacao("PAC-12345")?.tipo).toBe("paciente");
  });
  it("não pega pedaço de outra palavra nem texto sem código", () => {
    expect(extrairCodigoDeIndicacao("XUBR-0012")).toBeNull();
    expect(extrairCodigoDeIndicacao("Bom dia, quero saber o preço")).toBeNull();
    expect(extrairCodigoDeIndicacao(null)).toBeNull();
  });
});

describe("dados dos avisos", () => {
  it("só o primeiro nome", () => {
    expect(primeiroNome("  Maria da Silva ")).toBe("Maria");
    expect(primeiroNome("")).toBeNull();
  });
  it("data com o fuso de Brasília", () => {
    expect(dataComFuso(new Date("2026-12-02T17:30:05Z"))).toBe("2026-12-02T14:30:05-03:00");
  });
  it("espera crescente com teto de 6 horas", () => {
    expect(esperaDaTentativa(1)).toBe(60_000);
    expect(esperaDaTentativa(4)).toBe(8 * 60_000);
    expect(esperaDaTentativa(30)).toBe(360 * 60_000);
  });
});

describe("configuração e autenticação", () => {
  const org = "11111111-1111-4111-8111-111111111111";
  const canal = "22222222-2222-4222-8222-222222222222";
  const token = "t".repeat(40);

  it("desliga sem as variáveis ou com token curto", () => {
    expect(configDosParceiros({})).toBeNull();
    expect(
      configDosParceiros({ PARCEIROS_ORGANIZATION_ID: org, PARCEIROS_CHANNEL_SESSION_ID: canal, PARCEIROS_TOKEN: "curto" }),
    ).toBeNull();
    expect(
      configDosParceiros({ PARCEIROS_ORGANIZATION_ID: org, PARCEIROS_CHANNEL_SESSION_ID: canal, PARCEIROS_TOKEN: token }),
    ).toEqual({ organizationId: org, channelSessionId: canal, token });
  });
  it("a captura não precisa de token; os avisos exigem https", () => {
    expect(configDaCaptura({ PARCEIROS_ORGANIZATION_ID: org, PARCEIROS_CHANNEL_SESSION_ID: canal })).not.toBeNull();
    const base = { PARCEIROS_ORGANIZATION_ID: org, PARCEIROS_CHANNEL_SESSION_ID: canal, CRM_TOKEN_PARCEIROS: "x" };
    expect(configDosEventos({ ...base, PARCEIROS_EVENTOS_URL: "http://exemplo.test/f" })).toBeNull();
    expect(configDosEventos({ ...base, PARCEIROS_EVENTOS_URL: "https://exemplo.test/f" })).not.toBeNull();
  });
  it("confere o Bearer", () => {
    expect(tokenConfere(`Bearer ${token}`, token)).toBe(true);
    expect(tokenConfere(`bearer ${token}`, token)).toBe(true);
    expect(tokenConfere(`Bearer ${token}x`, token)).toBe(false);
    expect(tokenConfere(token, token)).toBe(false);
    expect(tokenConfere(null, token)).toBe(false);
  });
});
