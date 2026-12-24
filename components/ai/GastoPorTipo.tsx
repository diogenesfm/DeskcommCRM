"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useGastoPorTipo } from "@/hooks/ai/useGastoPorTipo";
import type { AiUsageFilters } from "@/hooks/ai/useAiUsage";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { rotuloDoProvedor } from "@/lib/ai/pontos/provedores";
import { PONTO_POR_ID } from "@/lib/ai/pontos/registro";

/** Quanto cada tipo de uso gastou no período: auditoria, imagem, áudio, respostas. */
export function GastoPorTipo({ filtros }: { filtros: AiUsageFilters }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const q = useGastoPorTipo(filtros);

  return (
    <Card className="p-4" data-testid="gasto-por-tipo">
      <h2 className="text-base font-semibold tracking-tight">{t("Gasto por tipo de uso")}</h2>
      {q.isLoading ? (
        <Skeleton className="mt-3 h-24 w-full" />
      ) : q.isError || !q.data ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3" role="alert">
          <p className="text-sm text-muted-foreground">{t("Não consegui ler o gasto por tipo de uso.")}</p>
          <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
            {t("Tentar de novo")}
          </Button>
        </div>
      ) : q.data.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t("Nenhuma chamada de IA neste período.")}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("Tipo de uso")}</TableHead>
                <TableHead>{t("Provedor e modelo")}</TableHead>
                <TableHead className="text-right">{t("Chamadas")}</TableHead>
                <TableHead className="text-right">{t("Tokens de entrada")}</TableHead>
                <TableHead className="text-right">{t("Tokens de saída")}</TableHead>
                <TableHead className="text-right">{t("Custo")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((l) => {
                const ponto = l.purpose ? PONTO_POR_ID.get(l.purpose) : undefined;
                return (
                  <TableRow key={`${l.purpose}|${l.provider}|${l.model}`}>
                    <TableCell className="font-medium">{ponto ? t(ponto.rotulo) : (l.purpose ?? "—")}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {l.provider ? t(rotuloDoProvedor(l.provider) ?? l.provider) : "—"}
                      {l.model ? ` · ${l.model}` : ""}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {l.chamadas.toLocaleString(idioma)}
                      {l.falhas > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          {l.falhas.toLocaleString(idioma)} {t("com falha")}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{l.input_tokens.toLocaleString(idioma)}</TableCell>
                    <TableCell className="text-right tabular-nums">{l.output_tokens.toLocaleString(idioma)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {(l.custo_cents / 100).toLocaleString("pt-BR", {
                        style: "currency",
                        currency: "USD",
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 4,
                      })}
                      {l.sem_custo > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          {l.sem_custo.toLocaleString(idioma)} {t("sem preço conhecido")}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}
