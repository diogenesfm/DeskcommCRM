"use client";
/**
 * Liga e desliga o número de não lidas no ícone do app (barra de tarefas).
 * Preferência deste aparelho; ver `lib/pwa/emblema-do-app.ts`.
 */
import { useEffect, useState } from "react";

import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { emblemaLigado, emblemaSuportado, gravarEmblemaLigado } from "@/lib/pwa/emblema-do-app";

export function EmblemaDoApp() {
  const t = useT();
  const [ligado, setLigado] = useState(true);
  const [suportado, setSuportado] = useState(true);

  useEffect(() => {
    setLigado(emblemaLigado());
    setSuportado(emblemaSuportado());
  }, []);

  return (
    <Card className="space-y-2 p-4 text-sm" data-testid="preferencia-emblema">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-1"
          checked={ligado}
          onChange={(e) => {
            setLigado(e.target.checked);
            gravarEmblemaLigado(e.target.checked);
          }}
          data-testid="emblema-ligado"
        />
        <span className="space-y-1">
          <span className="block font-medium">{t("Mostrar não lidas no ícone do app")}</span>
          <span className="block text-muted-foreground">
            {t("O ícone do CRM na barra de tarefas mostra quantas conversas têm mensagens não lidas. Vale só para este aparelho.")}
          </span>
        </span>
      </label>
      {!suportado && (
        <p className="text-xs text-muted-foreground">
          {t("Este navegador não mostra número no ícone. Instale o CRM como app pelo Chrome ou Edge para usar.")}
        </p>
      )}
    </Card>
  );
}
