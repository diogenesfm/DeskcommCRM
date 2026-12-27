import { describe, expect, it } from "vitest";

import { extrairRespostaAoStatus, lerRespostaAoStatus } from "./resposta-ao-status";

const JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD=";
const doStatus = (quotedMessage: unknown) => ({ remoteJid: "status@broadcast", stanzaId: "A54F", quotedMessage });

describe("resposta a um status", () => {
  it("foto e vídeo trazem tipo, legenda e miniatura", () => {
    expect(extrairRespostaAoStatus(doStatus({ imageMessage: { caption: " Promoção ", jpegThumbnail: JPEG } }))).toEqual({
      tipo: "imagem",
      legenda: "Promoção",
      miniatura: `data:image/jpeg;base64,${JPEG}`,
    });
    expect(extrairRespostaAoStatus(doStatus({ videoMessage: { jpegThumbnail: JPEG } }))?.tipo).toBe("video");
  });

  it("status de texto traz o texto; formato desconhecido ainda diz que é status", () => {
    expect(extrairRespostaAoStatus(doStatus({ extendedTextMessage: { text: "Abertos hoje" } }))).toEqual({ tipo: "texto", legenda: "Abertos hoje" });
    expect(extrairRespostaAoStatus(doStatus(undefined))).toEqual({ tipo: "outro" });
  });

  it("citação comum não é status", () => {
    expect(extrairRespostaAoStatus({ stanzaId: "A", quotedMessage: { conversation: "oi" } })).toBeNull();
    expect(extrairRespostaAoStatus(null)).toBeNull();
  });

  it("miniatura que não é JPEG, ou grande demais, fica de fora", () => {
    for (const jpegThumbnail of ["PHN2Zz4=", "/9j/\"onerror=", `/9j/${"A".repeat(50_000)}`, { 0: 255 }]) {
      expect(extrairRespostaAoStatus(doStatus({ imageMessage: { jpegThumbnail } }))).toEqual({ tipo: "imagem" });
    }
  });

  it("a leitura confere de novo o que está gravado", () => {
    expect(lerRespostaAoStatus({ tipo: "imagem", miniatura: "https://exemplo.com/a.jpg" })).toEqual({ tipo: "imagem" });
    expect(lerRespostaAoStatus({ tipo: "x" })).toBeNull();
    expect(lerRespostaAoStatus(undefined)).toBeNull();
  });
});
