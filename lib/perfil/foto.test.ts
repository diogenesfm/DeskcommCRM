import { describe, expect, it } from "vitest";

import { caminhoNovoDaFoto, fotoDoUsuario, fotoEhDoUsuario, urlPublicaDaFoto } from "./foto";

const EU = "11111111-1111-4111-8111-111111111111";
const OUTRA = "22222222-2222-4222-8222-222222222222";
const BASE = "https://crm.exemplo.com/";

describe("foto do usuário — caminho e dono", () => {
  it("o caminho novo fica no prefixo da pessoa e tem a forma <uuid>.<ext>", () => {
    const caminho = caminhoNovoDaFoto(EU, "jpg");
    expect(caminho.startsWith(`${EU}/`)).toBe(true);
    expect(fotoEhDoUsuario(caminho, EU)).toBe(true);
  });

  it("a foto de OUTRA pessoa não é desta (é o que impede apagar a foto alheia)", () => {
    expect(fotoEhDoUsuario(caminhoNovoDaFoto(OUTRA, "png"), EU)).toBe(false);
  });

  it("recusa caminho que escapa do prefixo", () => {
    expect(fotoEhDoUsuario(`${EU}/../${OUTRA}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg`, EU)).toBe(false);
    expect(fotoEhDoUsuario("", EU)).toBe(false);
    expect(fotoEhDoUsuario(null, EU)).toBe(false);
  });
});

describe("foto do usuário — o que a tela mostra", () => {
  it("a URL pública sai do caminho, sem barra dobrada", () => {
    expect(urlPublicaDaFoto(`${EU}/x.jpg`, BASE)).toBe(
      `https://crm.exemplo.com/storage/v1/object/public/user-photos/${EU}/x.jpg`,
    );
    expect(urlPublicaDaFoto(`${EU}/x.jpg`, "")).toBeNull();
  });

  it("o arquivo enviado vence o link colado", () => {
    const caminho = caminhoNovoDaFoto(EU, "jpg");
    expect(fotoDoUsuario({ avatar_path: caminho, avatar_url: "https://outro/x.png" }, EU, BASE)).toBe(
      urlPublicaDaFoto(caminho, BASE),
    );
  });

  it("caminho de outra pessoa no metadata é ignorado e cai no link", () => {
    const alheio = caminhoNovoDaFoto(OUTRA, "jpg");
    expect(fotoDoUsuario({ avatar_path: alheio, avatar_url: "https://outro/x.png" }, EU, BASE)).toBe(
      "https://outro/x.png",
    );
  });

  it("sem nada, nenhuma foto", () => {
    expect(fotoDoUsuario({}, EU, BASE)).toBeNull();
    expect(fotoDoUsuario(null, EU, BASE)).toBeNull();
    expect(fotoDoUsuario({ avatar_url: "  " }, EU, BASE)).toBeNull();
  });
});
