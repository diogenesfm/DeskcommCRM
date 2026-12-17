"use client";
/**
 * Encaixa o logo do canal num quadrado de 256×256 NO NAVEGADOR, sem cortar e
 * mantendo a transparência (sai PNG). O logo de um site costuma ter vários
 * centos de KB, e o bucket aceita até 256 KB. O servidor confere tudo de novo
 * (tamanho, bytes e antivírus) — o que acontece aqui é conforto, não segurança.
 */
import { LADO_DO_LOGO_DO_CANAL, TAMANHO_MAXIMO_DO_LOGO_DO_CANAL } from "@/lib/channels/aparencia";

export async function encaixarLogo(arquivo: File): Promise<Blob> {
  const imagem = await createImageBitmap(arquivo);
  for (const lado of [LADO_DO_LOGO_DO_CANAL, LADO_DO_LOGO_DO_CANAL / 2]) {
    const escala = Math.min(lado / imagem.width, lado / imagem.height, 1);
    const largura = Math.max(1, Math.round(imagem.width * escala));
    const altura = Math.max(1, Math.round(imagem.height * escala));
    const canvas = document.createElement("canvas");
    canvas.width = lado;
    canvas.height = lado;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("sem_canvas");
    ctx.drawImage(imagem, (lado - largura) / 2, (lado - altura) / 2, largura, altura);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (blob && blob.size <= TAMANHO_MAXIMO_DO_LOGO_DO_CANAL) {
      imagem.close();
      return blob;
    }
  }
  imagem.close();
  throw new Error("logo_grande_demais");
}
