"use client";
/** Uma linha da lista: a mesma na tela Programas e na conversa. */
import { Badge } from "@/components/ui/badge";
import { useT } from "@/hooks/i18n/useT";
import { ROTULO_DO_SISTEMA, type Programa } from "@/lib/programas/lista";

export function DetalhesDoPrograma({ programa: p }: { programa: Programa }) {
  const t = useT();
  return (
    <div className="min-w-0 flex-1 basis-56 space-y-0.5 text-sm">
      <p className="font-medium wrap-anywhere">{p.nome}{p.versoes ? ` · ${p.versoes}` : ""}</p>
      <p className="wrap-anywhere">{p.valor ?? t("Valor não informado")}</p>
      <div className="flex flex-wrap gap-1">
        {p.sistema && <Badge variant="outline">{t(ROTULO_DO_SISTEMA[p.sistema])}</Badge>}
        {p.remoto !== null && <Badge variant="outline">{p.remoto ? t("Instala remoto") : t("Só presencial")}</Badge>}
        {p.licenca && <Badge variant="outline" className="whitespace-normal">{p.licenca}</Badge>}
      </div>
      {p.requisitos && <p className="text-muted-foreground wrap-anywhere">{t("Requisitos")}: {p.requisitos}</p>}
      {p.observacoes && <p className="text-muted-foreground wrap-anywhere">{p.observacoes}</p>}
      {p.site && <a href={p.site} target="_blank" rel="noopener noreferrer" className="text-primary underline">{t("Site do instalador")}</a>}
    </div>
  );
}
