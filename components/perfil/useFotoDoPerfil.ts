"use client";
/**
 * Enviar e remover a foto do usuário, para o perfil e para o menu do topo.
 *
 * A foto é reduzida NO NAVEGADOR para um quadrado de 512×512 em JPG antes de
 * sair: a foto de um celular tem vários MB, e o bucket aceita até 256 KB.
 * O corte é pelo centro. O servidor confere tudo de novo (tamanho, bytes e
 * antivírus) — o que acontece aqui é conforto, não segurança.
 */
import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { useT } from "@/hooks/i18n/useT";
import { LADO_DA_FOTO, TAMANHO_MAXIMO_DA_FOTO } from "@/lib/perfil/foto";

const ROTA = "/api/v1/me/foto";

async function reduzirParaQuadrado(arquivo: File): Promise<Blob> {
  const imagem = await createImageBitmap(arquivo);
  const lado = Math.min(imagem.width, imagem.height);
  const canvas = document.createElement("canvas");
  canvas.width = LADO_DA_FOTO;
  canvas.height = LADO_DA_FOTO;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("sem_canvas");
  ctx.drawImage(
    imagem,
    (imagem.width - lado) / 2,
    (imagem.height - lado) / 2,
    lado,
    lado,
    0,
    0,
    LADO_DA_FOTO,
    LADO_DA_FOTO,
  );
  imagem.close();
  for (const qualidade of [0.85, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", qualidade),
    );
    if (blob && blob.size <= TAMANHO_MAXIMO_DA_FOTO) return blob;
  }
  throw new Error("foto_grande_demais");
}

async function mensagemDoErro(resposta: Response): Promise<string | null> {
  const corpo = (await resposta.json().catch(() => null)) as { error?: { message?: string } } | null;
  return corpo?.error?.message ?? null;
}

export function useFotoDoPerfil() {
  const t = useT();
  const router = useRouter();
  const entrada = useRef<HTMLInputElement | null>(null);
  const [enviando, setEnviando] = useState(false);

  const escolher = useCallback(() => entrada.current?.click(), []);

  const enviar = useCallback(
    async (arquivo: File) => {
      setEnviando(true);
      try {
        let foto: Blob;
        try {
          foto = await reduzirParaQuadrado(arquivo);
        } catch {
          toast.error(t("Não consegui ler esta imagem. Envie uma foto em JPG ou PNG."));
          return;
        }
        const form = new FormData();
        form.append("file", foto, "foto.jpg");
        const resposta = await fetch(ROTA, { method: "POST", body: form });
        if (!resposta.ok) {
          toast.error((await mensagemDoErro(resposta)) ?? t("Erro ao enviar a foto."));
          return;
        }
        toast.success(t("Foto atualizada."));
        router.refresh();
      } catch {
        toast.error(t("Erro ao enviar a foto."));
      } finally {
        setEnviando(false);
      }
    },
    [router, t],
  );

  const remover = useCallback(async () => {
    setEnviando(true);
    try {
      const resposta = await fetch(ROTA, { method: "DELETE" });
      if (!resposta.ok) {
        toast.error((await mensagemDoErro(resposta)) ?? t("Erro ao remover a foto."));
        return;
      }
      toast.success(t("Foto removida."));
      router.refresh();
    } catch {
      toast.error(t("Erro ao remover a foto."));
    } finally {
      setEnviando(false);
    }
  }, [router, t]);

  /** A entrada de arquivo escondida; o componente que usa o hook a renderiza. */
  const propsDaEntrada = {
    ref: entrada,
    type: "file" as const,
    accept: "image/jpeg,image/png",
    className: "hidden",
    "data-testid": "entrada-da-foto",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const arquivo = e.target.files?.[0];
      e.target.value = "";
      if (arquivo) void enviar(arquivo);
    },
  };

  return { escolher, remover, enviando, propsDaEntrada };
}
