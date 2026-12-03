"use client";

/**
 * Itens do menu da conversa (9519): "Sincronizar com o WhatsApp" (etiquetas e
 * mensagens antigas deste chat) e "Marcar como não lida" (no CRM e no celular).
 * Só aparecem na conversa do WhatsApp conectado por QR code.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { ArrowsClockwise, EnvelopeSimple } from "@/lib/ui/icons";

type Mensagens =
  | { status: "concluida" | "rodando" | "erro"; gravadas: number }
  | { status: "acervo_desligado" | "grupo" | "ocupado" };

export function ItensDeSincronizacao({ conversationId }: { conversationId: string }) {
  const t = useT();
  const qc = useQueryClient();
  const [sincronizando, setSincronizando] = useState(false);

  function frase(m: Mensagens): string {
    switch (m.status) {
      case "concluida":
        return t("Sincronizada: {n} mensagens antigas trazidas.").replace("{n}", String(m.gravadas));
      case "rodando":
        return t("Sincronizando: {n} mensagens trazidas até agora. O restante chega em alguns minutos.").replace("{n}", String(m.gravadas));
      case "erro":
        return t("As etiquetas foram atualizadas, mas a busca das mensagens antigas parou por um erro.");
      case "acervo_desligado":
        return t("Etiquetas atualizadas. Para trazer mensagens antigas, ligue 'Guardar o histórico' na conexão.");
      case "grupo":
        return t("Etiquetas atualizadas. Mensagens antigas de grupo não são importadas.");
      case "ocupado":
        return t("Etiquetas atualizadas. Já há uma importação de histórico andando neste número; tente de novo quando ela terminar.");
    }
  }

  async function sincronizar() {
    setSincronizando(true);
    const aviso = toast.loading(t("Sincronizando com o WhatsApp…"));
    try {
      const r = await apiClient.post<{ data: { etiquetas: "ok" | "falhou"; mensagens: Mensagens } }>(
        `/api/v1/conversations/${conversationId}/sincronizar-whatsapp`,
        {},
        { timeoutMs: 60_000 },
      );
      const texto = frase(r.data.mensagens);
      if (r.data.mensagens.status === "erro" || r.data.etiquetas === "falhou") toast.error(texto, { id: aviso });
      else toast.success(texto, { id: aviso });
    } catch (err) {
      toast.error(err instanceof ApiError && err.message ? err.message : t("Não foi possível sincronizar agora."), { id: aviso });
    } finally {
      setSincronizando(false);
      await qc.invalidateQueries();
    }
  }

  async function marcarNaoLida() {
    try {
      await apiClient.post(`/api/v1/conversations/${conversationId}/mark-unread`, {});
      toast.success(t("Conversa marcada como não lida."));
    } catch {
      toast.error(t("Não foi possível marcar como não lida."));
    } finally {
      await qc.invalidateQueries();
    }
  }

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={sincronizando} onSelect={() => void sincronizar()} data-testid="sincronizar-conversa">
        <ArrowsClockwise size={16} aria-hidden className="mr-2" />
        {t("Sincronizar com o WhatsApp")}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void marcarNaoLida()} data-testid="marcar-nao-lida">
        <EnvelopeSimple size={16} aria-hidden className="mr-2" />
        {t("Marcar como não lida")}
      </DropdownMenuItem>
    </>
  );
}
