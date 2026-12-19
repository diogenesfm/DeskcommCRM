"use client";
import { useSyncExternalStore } from "react";

import { DropdownMenuCheckboxItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useT } from "@/hooks/i18n/useT";
import { definirSequencia, inscrever, sequenciaLigada } from "@/lib/inbox/tocador-de-audio";

/** Menu da conversa: ao terminar um áudio, tocar o próximo. Ligado de fábrica, por navegador. */
export function ItemDeSequenciaDeAudios() {
  const t = useT();
  const ligada = useSyncExternalStore(inscrever, sequenciaLigada, () => true);
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem checked={ligada} onCheckedChange={(v) => definirSequencia(v === true)}>
        {t("Tocar áudios em sequência")}
      </DropdownMenuCheckboxItem>
    </>
  );
}
