"use client";
import { AlertDialogDescription, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useT } from "@/hooks/i18n/useT";

/** O que a pessoa lê antes de bloquear; o cabeçalho e o menu da lista usam o mesmo. */
export function TextoDoBloqueio() {
  const t = useT();
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>{t("Bloquear este número no CRM?")}</AlertDialogTitle>
      <AlertDialogDescription>
        {t(
          "As mensagens continuam guardadas, mas não avisam, não contam como não lidas e a IA não responde. A conversa vai para a aba Spam e ninguém envia mensagem até desbloquear. O contato não é avisado, e o celular continua recebendo.",
        )}
      </AlertDialogDescription>
    </AlertDialogHeader>
  );
}
