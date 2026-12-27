"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AiUsageFilters } from "@/hooks/ai/useAiUsage";
import { useGastoDaAuditoria } from "@/hooks/ai/useGastoDaAuditoria";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";

/** Quanto a auditoria do atendimento gastou com cada pessoa no período. Some sem auditoria. */
export function GastoDaAuditoriaPorAtendente({ filtros }: { filtros: AiUsageFilters }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const q = useGastoDaAuditoria(filtros);
  if (q.data?.length === 0) return null;

  return (
    <Card className="p-4" data-testid="gasto-da-auditoria">
      <h2 className="text-base font-semibold tracking-tight">{t("Gasto da auditoria por atendente")}</h2>
      {q.isLoading ? (
        <Skeleton className="mt-3 h-24 w-full" />
      ) : q.isError || !q.data ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3" role="alert">
          <p className="text-sm text-muted-foreground">{t("Não consegui ler o gasto da auditoria.")}</p>
          <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
            {t("Tentar de novo")}
          </Button>
        </div>
      ) : (
        <>
          <div className="mt-3 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Atendente")}</TableHead>
                  <TableHead className="text-right">{t("Chamadas")}</TableHead>
                  <TableHead className="text-right">{t("Tokens de entrada")}</TableHead>
                  <TableHead className="text-right">{t("Tokens de saída")}</TableHead>
                  <TableHead className="text-right">{t("Custo")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.map((l) => (
                  <TableRow key={`${l.tipo}|${l.user_id}`}>
                    <TableCell className="font-medium">
                      {l.tipo === "agente"
                        ? t("Agente de IA")
                        : l.tipo === "nao_identificado"
                          ? t("Sem atendente identificado")
                          : (l.nome ?? t("Sem nome"))}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{l.chamadas.toLocaleString(idioma)}</TableCell>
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
                ))}
              </TableBody>
            </Table>
          </div>
          {q.data.some((l) => l.tipo === "nao_identificado") && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("Sem atendente identificado: auditorias antigas ou avaliações que falharam. Esse valor não é dividido entre a equipe.")}
            </p>
          )}
        </>
      )}
    </Card>
  );
}
