import { describe, expect, it } from "vitest";

import { abreNoNavegadorSemRisco, tipoParaServir } from "./tipo-que-abre";

describe("abreNoNavegadorSemRisco", () => {
  it.each([
    "image/jpeg", "image/png", "image/webp", "image/gif", "audio/ogg; codecs=opus", "audio/mp4",
    "video/mp4", "application/mp4", "application/pdf", "Application/PDF", "text/plain; charset=utf-8", "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ])("%s segue abrindo como antes", (mime) => {
    expect(abreNoNavegadorSemRisco(mime)).toBe(true);
    expect(tipoParaServir(mime)).toBe(mime);
  });

  it.each([
    "text/html", " TEXT/HTML ", "text/html; charset=utf-8", "application/xhtml+xml", "image/svg+xml",
    "text/xml", "application/xml", "video/x+xml", "application/javascript", "multipart/x-mixed-replace",
    // O navegador lê o ÚLTIMO tipo de uma lista com vírgula.
    "audio/ogg,text/html", "application/pdf;x=1,text/html",
    "application/octet-stream", "desconhecido", "", null, undefined,
  ])("%s só baixa", (mime) => {
    expect(abreNoNavegadorSemRisco(mime)).toBe(false);
    expect(tipoParaServir(mime)).toBe("application/octet-stream");
  });
});
