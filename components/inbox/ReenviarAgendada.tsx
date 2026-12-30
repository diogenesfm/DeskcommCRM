"use client";
/**
 * "Reenviar agora" de um agendamento que não saiu — na tela "Mensagens
 * agendadas" e no popup da conversa. Quem decide COMO reenviar é a rota; aqui só
 * se pergunta antes quando a mensagem pode já ter chegado ao cliente.
 */
import { useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { podeReenviarAgendamento, type AgendamentoComMensagem } from "@/lib/agendamento-mensagem/desfecho";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { motivoDaFalhaDaMensagem } from "@/lib/inbox/motivo-da-falha";

interface Resposta {
  data: { status: string; error_code?: string | null; error_message?: string | null };
}

export function ReenviarAgendada({
  agendamento,
  onReenviada,
}: {
  agendamento: AgendamentoComMensagem & { id: string };
  onReenviada: () => Promise<unknown>;
}) {
  const t = useT();
  const [ocupado, setOcupado] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  if (!podeReenviarAgendamento(agendamento)) return null;

  async function reenviar(confirmado: boolean) {
    setOcupado(true);
    try {
      const { data } = await apiClient.post<Resposta>(
        `/api/v1/mensagens-agendadas/${agendamento.id}/reenviar`,
        confirmado ? { confirmado: true } : {},
      );
      setConfirmando(false);
      if (data.status === "failed") {
        toast.error(t("A mensagem não saiu de novo."), {
          description: motivoDaFalhaDaMensagem(
            { error_code: data.error_code ?? null, error_message: data.error_message ?? null },
            t,
          ),
        });
      } else if (data.status === "agendada") {
        toast.success(t("A mensagem sai em até 1 minuto."));
      } else if (data.status === "queued") {
        toast.success(t("Na fila de envio"));
      } else {
        toast.success(t("Mensagem enviada."));
      }
      await onReenviada();
    } catch (err) {
      if (err instanceof ApiError && err.code === "confirmacao_necessaria") {
        setConfirmando(true);
        return;
      }
      setConfirmando(false);
      showApiError(err);
      await onReenviada();
    } finally {
      setOcupado(false);
    }
  }

  return (
    <>
      <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={ocupado} onClick={() => void reenviar(false)}>
        {t("Reenviar agora")}
      </Button>
      <AlertDialog open={confirmando} onOpenChange={(aberto) => !ocupado && setConfirmando(aberto)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Enviar esta mensagem de novo?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Pode ser que esta mensagem já tenha chegado. Confira no WhatsApp do cliente antes de enviar de novo.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={ocupado}>{t("Cancelar")}</AlertDialogCancel>
            <Button disabled={ocupado} onClick={() => void reenviar(true)}>
              {t("Enviar de novo")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
