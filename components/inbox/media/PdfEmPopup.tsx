"use client";
import { useEffect, useState } from "react";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import { ArrowSquareOut, DownloadSimple } from "@/lib/ui/icons";

/**
 * O navegador mostra PDF dentro da página? Celular fica de fora: o Android não
 * mostra, e o iPhone mostra só a primeira página.
 */
export function mostraPdfNaPagina(): boolean {
  return navigator.pdfViewerEnabled === true && !window.matchMedia?.("(pointer: coarse)").matches;
}

/**
 * O PDF sobre a conversa. Os bytes viram um endereço `blob:` porque as respostas
 * do app e do armazenamento não podem ser emolduradas. O tipo é FIXO em PDF: um
 * arquivo que mente ser PDF nunca é aberto como página dentro do CRM.
 */
export function PdfEmPopup({
  src,
  baixarSrc,
  titulo,
  onFechar,
}: {
  src: string;
  baixarSrc: string;
  titulo: string;
  onFechar: () => void;
}) {
  const t = useT();
  const [endereco, setEndereco] = useState<string | null>(null);
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    const cancelar = new AbortController();
    let criado: string | null = null;
    void (async () => {
      try {
        const resposta = await fetch(src, { signal: cancelar.signal });
        if (!resposta.ok) throw new Error(String(resposta.status));
        const bytes = await resposta.arrayBuffer();
        if (cancelar.signal.aborted) return;
        criado = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        setEndereco(criado);
      } catch {
        if (!cancelar.signal.aborted) setFalhou(true);
      }
    })();
    return () => {
      cancelar.abort();
      if (criado) URL.revokeObjectURL(criado);
    };
  }, [src]);

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="flex h-[90vh] max-w-5xl flex-col gap-2 p-3" aria-describedby={undefined}>
        <div className="flex items-center gap-1 pr-10">
          <DialogTitle className="min-w-0 flex-1 truncate text-sm font-medium" title={titulo}>
            {titulo}
          </DialogTitle>
          <a href={baixarSrc} target="_blank" rel="noreferrer" aria-label={t("Baixar")} title={t("Baixar")}
            className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground">
            <DownloadSimple size={18} aria-hidden />
          </a>
          <a href={src} target="_blank" rel="noreferrer" aria-label={t("Abrir em outra aba")} title={t("Abrir em outra aba")}
            className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground">
            <ArrowSquareOut size={18} aria-hidden />
          </a>
        </div>
        {endereco ? (
          <iframe src={endereco} title={titulo} className="min-h-0 w-full flex-1 rounded-md border border-border" />
        ) : (
          <p role={falhou ? "alert" : "status"} className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            {falhou ? t("Não consegui mostrar o PDF aqui. Abra em outra aba ou baixe.") : t("Carregando…")}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
