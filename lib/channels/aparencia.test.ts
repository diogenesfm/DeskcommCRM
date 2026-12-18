import { describe, expect, it } from "vitest";

import {
  aparenciaDoCanal,
  BUCKET_DE_LOGOS_DO_CANAL,
  caminhoNovoDoLogoDoCanal,
  corDoCanalValida,
  logoEhDoCanal,
  prefixoDoLogoDoCanal,
  urlDoLogoDoCanal,
} from "./aparencia";

/**
 * COR E LOGO DE CADA CANAL (docs/specs/cor-e-logo-do-canal.md).
 *
 * A cor vira CSS na tela, então só `#RRGGBB` passa. O logo mora num bucket
 * público, no prefixo `<org>/<canal>/`, e só um caminho com essa forma vira URL.
 */

const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL = "22222222-2222-4222-8222-222222222222";
const OUTRO_CANAL = "33333333-3333-4333-8333-333333333333";
const ARQUIVO = "44444444-4444-4444-8444-444444444444";
const BASE = "https://crm.exemplo.com";

describe("corDoCanalValida", () => {
  it("aceita # mais 6 dígitos hexadecimais, maiúsculos ou minúsculos", () => {
    expect(corDoCanalValida("#1a2B3c")).toBe(true);
    expect(corDoCanalValida("#FFFFFF")).toBe(true);
  });

  it("recusa qualquer outra coisa, inclusive o que seria injeção de CSS", () => {
    for (const v of ["1a2b3c", "#fff", "#1a2b3c4d", "red", "#1a2b3c;background:url(x)", "", null, 123]) {
      expect(corDoCanalValida(v)).toBe(false);
    }
  });
});

describe("caminho do logo", () => {
  it("nasce no prefixo da empresa e do canal, com nome uuid e a extensão pedida", () => {
    const caminho = caminhoNovoDoLogoDoCanal(ORG, CANAL, "png");
    expect(prefixoDoLogoDoCanal(ORG, CANAL)).toBe(`${ORG}/${CANAL}/`);
    expect(caminho).toMatch(new RegExp(`^${ORG}/${CANAL}/[0-9a-f-]{36}\\.png$`));
    expect(logoEhDoCanal(caminho, ORG, CANAL)).toBe(true);
  });

  it("o logo de outro canal, ou um caminho que tenta sair do prefixo, não é deste canal", () => {
    expect(logoEhDoCanal(`${ORG}/${OUTRO_CANAL}/${ARQUIVO}.png`, ORG, CANAL)).toBe(false);
    expect(logoEhDoCanal(`${ORG}/${CANAL}/../${OUTRO_CANAL}/${ARQUIVO}.png`, ORG, CANAL)).toBe(false);
    expect(logoEhDoCanal(null, ORG, CANAL)).toBe(false);
  });
});

describe("urlDoLogoDoCanal", () => {
  it("monta a URL pública do bucket", () => {
    const caminho = `${ORG}/${CANAL}/${ARQUIVO}.jpg`;
    expect(urlDoLogoDoCanal(caminho, BASE)).toBe(
      `${BASE}/storage/v1/object/public/${BUCKET_DE_LOGOS_DO_CANAL}/${caminho}`,
    );
  });

  it("caminho fora da forma esperada não vira URL", () => {
    expect(urlDoLogoDoCanal("../segredo.png", BASE)).toBeNull();
    expect(urlDoLogoDoCanal(`${ORG}/${CANAL}/logo.svg`, BASE)).toBeNull();
    expect(urlDoLogoDoCanal(`${ORG}/${CANAL}/${ARQUIVO}.png`, "")).toBeNull();
  });
});

describe("aparenciaDoCanal", () => {
  it("canal sem cor e sem logo: nada muda", () => {
    expect(aparenciaDoCanal({ cor: null, logo_caminho: null }, BASE)).toEqual({
      cor: null,
      frente: null,
      logoUrl: null,
    });
    expect(aparenciaDoCanal(null, BASE)).toEqual({ cor: null, frente: null, logoUrl: null });
  });

  it("cor válida traz a frente legível sobre ela", () => {
    expect(aparenciaDoCanal({ cor: "#000000" }, BASE)).toMatchObject({ cor: "#000000", frente: "#ffffff" });
    expect(aparenciaDoCanal({ cor: "#ffff00" }, BASE)).toMatchObject({ cor: "#ffff00" });
    expect(aparenciaDoCanal({ cor: "#ffff00" }, BASE).frente).not.toBe("#ffffff");
  });

  it("cor inválida vinda do banco é ignorada", () => {
    expect(aparenciaDoCanal({ cor: "red;x" }, BASE).cor).toBeNull();
  });

  it("logo com caminho válido vira URL", () => {
    const caminho = `${ORG}/${CANAL}/${ARQUIVO}.png`;
    expect(aparenciaDoCanal({ logo_caminho: caminho }, BASE).logoUrl).toBe(urlDoLogoDoCanal(caminho, BASE));
  });
});
