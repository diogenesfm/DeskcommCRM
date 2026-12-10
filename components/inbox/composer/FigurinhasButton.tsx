"use client";
/**
 * Figurinhas favoritas no compositor (melhorias de dez/2026). Abre a grade das
 * favoritas de quem está logado; clicar envia, segurar o "×" tira dos favoritos.
 * Para favoritar, use "Favoritar figurinha" no menu de uma figurinha recebida.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { Sticker, X } from "@/lib/ui/icons";

interface Favorita {
  id: string;
  mime: string;
  url: string | null;
}

export function FigurinhasButton({
  disabled,
  onEnviar,
}: {
  disabled?: boolean;
  /** Recebe o caminho já dentro da conversa (`/preparar`) e envia como `sticker`. */
  onEnviar: (figurinhaId: string) => Promise<void>;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [enviando, setEnviando] = useState<string | null>(null);
  const lista = useQuery({
    queryKey: ["figurinhas-favoritas"],
    enabled: aberto,
    staleTime: 30 * 60_000,
    queryFn: async () => (await apiClient.get<{ data: Favorita[] }>("/api/v1/figurinhas")).data,
  });
  const remover = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/v1/figurinhas?id=${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["figurinhas-favoritas"] }),
  });

  return (
    <Popover open={aberto} onOpenChange={setAberto}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="shrink-0"
          disabled={disabled}
          aria-label={t("Figurinhas")}
          title={t("Figurinhas")}
          data-testid="botao-figurinhas"
        >
          <Sticker size={20} aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-2" align="start">
        <p className="px-1 pb-2 text-xs font-medium">{t("Figurinhas favoritas")}</p>
        {lista.isLoading && <p className="px-1 text-xs text-muted-foreground">{t("Carregando…")}</p>}
        {lista.data && lista.data.length === 0 && (
          <p className="px-1 text-xs text-muted-foreground">
            {t("Nenhuma figurinha salva. Abra o menu de uma figurinha recebida e escolha \"Favoritar figurinha\".")}
          </p>
        )}
        {lista.data && lista.data.length > 0 && (
          <div className="grid max-h-72 grid-cols-4 gap-2 overflow-y-auto">
            {lista.data.map((f) => (
              <div key={f.id} className="group relative">
                <button
                  type="button"
                  className="flex size-16 items-center justify-center rounded-md hover:bg-surface-elevated disabled:opacity-50"
                  disabled={enviando !== null || !f.url}
                  aria-label={t("Enviar figurinha")}
                  onClick={async () => {
                    setEnviando(f.id);
                    try {
                      await onEnviar(f.id);
                      setAberto(false);
                    } catch {
                      toast.error(t("Não consegui enviar a figurinha."));
                    } finally {
                      setEnviando(null);
                    }
                  }}
                >
                  {f.url && <img src={f.url} alt="" className="max-h-14 max-w-14 object-contain" />}
                </button>
                <button
                  type="button"
                  className="absolute -right-1 -top-1 hidden rounded-full border bg-background p-0.5 group-hover:block"
                  aria-label={t("Tirar dos favoritos")}
                  title={t("Tirar dos favoritos")}
                  onClick={() => remover.mutate(f.id)}
                >
                  <X size={10} aria-hidden />
                </button>
              </div>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
