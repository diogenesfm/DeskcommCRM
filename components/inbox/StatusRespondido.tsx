"use client";
import { useT } from "@/hooks/i18n/useT";
import type { RespostaAoStatus } from "@/lib/messaging/resposta-ao-status";
import { cn } from "@/lib/utils";

const NOME_DO_TIPO = {
  imagem: "Foto",
  video: "Vídeo",
  audio: "Áudio",
  texto: "Texto",
  outro: "Publicação",
} as const;

/** O status do WhatsApp a que a mensagem responde: miniatura, tipo e legenda. */
export function StatusRespondido({ status, dono, saida }: { status: RespostaAoStatus; dono: "empresa" | "cliente"; saida: boolean }) {
  const t = useT();
  return (
    <div
      data-testid="status-respondido"
      className={cn(
        "mb-1 flex w-full items-center gap-2 rounded-md border-l-2 px-2 py-1 text-xs",
        saida ? "border-primary-foreground/50 bg-primary-foreground/10" : "border-primary bg-background/60",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block font-medium opacity-80">
          {dono === "empresa" ? t("Respondeu ao seu status") : t("Resposta ao status do cliente")}
        </span>
        <span className="line-clamp-2 wrap-anywhere opacity-70">
          {t(NOME_DO_TIPO[status.tipo])}
          {status.legenda ? `: ${status.legenda}` : ""}
        </span>
      </span>
      {status.miniatura && (
        // eslint-disable-next-line @next/next/no-img-element -- miniatura embutida (data:), sem endereço para otimizar
        <img src={status.miniatura} alt={t("Miniatura do status")} className="size-14 shrink-0 rounded object-cover" />
      )}
    </div>
  );
}
