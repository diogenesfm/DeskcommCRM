"use client";
import { TextoDoBloqueio } from "@/components/inbox/TextoDoBloqueio";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
} from "@/components/ui/alert-dialog";
import { useT } from "@/hooks/i18n/useT";
import { useBloqueioDoNumero } from "@/hooks/inbox/useBloqueioDoNumero";

/** A confirmação do bloqueio no menu "⋯" do cabeçalho. */
export function ConfirmarBloqueio({
  conversaId,
  aberto,
  onAberto,
}: {
  conversaId: string;
  aberto: boolean;
  onAberto: (aberto: boolean) => void;
}) {
  const t = useT();
  const bloqueio = useBloqueioDoNumero(conversaId);
  return (
    <AlertDialog open={aberto} onOpenChange={onAberto}>
      <AlertDialogContent data-testid="confirmar-bloqueio">
        <TextoDoBloqueio />
        <AlertDialogFooter>
          <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => bloqueio.mutate(true)}>{t("Bloquear número")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
