"use client";
/**
 * Os avisos já criados: próximo envio, quantos saíram, quantos falharam e o
 * botão de cancelar o que ainda está agendado no lote.
 */
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { Button } from "@/components/ui/button";
import type { ResumoDoLote } from "@/lib/avisos-equipe/lista";
import { api } from "./api";

const FUSO = "America/Sao_Paulo";

function quando(iso: string, tag: string): string {
  return new Intl.DateTimeFormat(tag, { dateStyle: "short", timeStyle: "short", timeZone: FUSO }).format(new Date(iso));
}

export function AvisosAgendados({ lotes, aoMudar }: { lotes: ResumoDoLote[]; aoMudar: () => void }) {
  const t = useT();
  const tag = useTagDeIdioma();
  const rotuloDaMidia = (l: ResumoDoLote) =>
    l.midia_tipo === "audio" ? t("Mensagem de voz") : l.midia_tipo === "image" ? t("Imagem") : l.midia_tipo === "video" ? t("Vídeo") : l.midia_tipo ? t("Documento") : null;

  const cancelar = async (l: ResumoDoLote) => {
    if (!window.confirm(t("Cancelar o que ainda não saiu deste aviso?"))) return;
    try {
      const r = await api.cancelarLote(l.lote_id);
      toast.success(`${r.canceladas} ${t("envio(s) cancelado(s).")}`);
      aoMudar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  };

  if (lotes.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-text-muted">
        {t("Nenhum aviso criado ainda.")}
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {lotes.map((l) => (
        <li key={l.lote_id} className="rounded-lg border border-border p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 whitespace-pre-wrap text-sm">{l.texto || rotuloDaMidia(l)}</p>
              <p className="mt-1 text-xs text-text-muted">
                {[
                  `${t("Criado em")} ${quando(l.criado_em, tag)}`,
                  l.proximo_envio ? `${t("Próximo envio")} ${quando(l.proximo_envio, tag)}` : null,
                  l.recorrencia !== "nenhuma" ? t("Repete") : null,
                  rotuloDaMidia(l),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            {l.agendadas > 0 ? (
              <Button type="button" size="sm" variant="outline" onClick={() => void cancelar(l)}>
                {t("Cancelar aviso")}
              </Button>
            ) : null}
          </div>
          <p className="mt-2 text-xs">
            {l.total} {t("pessoa(s)")} · {l.encaminhadas} {t("enviada(s)")} · {l.agendadas} {t("agendada(s)")}
            {l.falhas ? ` · ${l.falhas} ${t("com falha")}` : ""}
            {l.canceladas ? ` · ${l.canceladas} ${t("cancelada(s)")}` : ""}
          </p>
          <p className="mt-1 truncate text-xs text-text-muted">{l.destinatarios.map((d) => d.nome ?? "?").join(", ")}</p>
        </li>
      ))}
    </ul>
  );
}
