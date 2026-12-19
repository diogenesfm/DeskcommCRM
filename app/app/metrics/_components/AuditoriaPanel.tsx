"use client";

/**
 * Quadro "Nota da auditoria" (etapa 2 da auditoria com playbook; spec
 * followup-de-anuncios §3.2): por atendente, quantos atendimentos foram
 * auditados no período, a nota média (0 a 100, a revisada pelo gerente quando
 * existe) e quantos ficaram em cada faixa. O agente de IA tem linha própria.
 *
 * Mesma forma de "Por canal" e de "Performance por atendente": mesmo `Card`,
 * mesma `Table`, o mesmo filtro de atendente da página. O atendente vê só a
 * própria linha (a rota força o filtro); os detalhes de cada nota ficam na aba
 * Auditoria do Follow-up, que é do gerente.
 */
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useT } from "@/hooks/i18n/useT";
import { useAuditoriaMetrics } from "@/hooks/metrics/useAuditoriaMetrics";
import type { JanelaDeMetricas } from "@/lib/metrics/periodo-do-desempenho";
import { ErroDoPainel } from "./ErroDoPainel";

const CELULA_DE_NUMERO = "text-right tabular-nums max-md:p-0 max-md:text-left max-md:before:mr-1 max-md:before:text-muted-foreground max-md:before:content-[attr(data-rotulo)]";

interface Props {
  owner: string | null;
  janela: JanelaDeMetricas;
  canCompare: boolean;
  currentUserId: string;
}

function pct(n: number, total: number): string {
  return total ? `${Math.round((n / total) * 100)}%` : "—";
}

export function AuditoriaPanel({ owner, janela, canCompare, currentUserId }: Props) {
  const t = useT();
  const titulo = canCompare ? t("Nota da auditoria por atendente") : t("Sua nota na auditoria");
  const { data, isLoading, isError, isFetching, refetch } = useAuditoriaMetrics(owner, janela);

  if (janela === undefined || isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label={titulo}>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{titulo}</CardTitle>
        </CardHeader>
        <CardContent>
          <ErroDoPainel mensagem={t("Erro ao carregar as notas da auditoria.")} tentando={isFetching} onRetry={() => void refetch()} />
        </CardContent>
      </Card>
    );
  }

  const linhas = data.data.atendentes ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{titulo}</CardTitle>
      </CardHeader>
      <CardContent>
        {linhas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("Nenhum atendimento auditado no período. A auditoria roda uma vez por semana, na aba Auditoria do Follow-up.")}
          </p>
        ) : (
          <Table className="max-md:block">
            <TableHeader className="max-md:hidden">
              <TableRow>
                <TableHead>{t("Atendente")}</TableHead>
                <TableHead className="text-right">{t("Auditados")}</TableHead>
                <TableHead className="text-right">{t("Nota média")}</TableHead>
                <TableHead className="text-right">{t("Bom")}</TableHead>
                <TableHead className="text-right">{t("Regular")}</TableHead>
                <TableHead className="text-right">{t("Ruim")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="max-md:block">
              {linhas.map((l) => (
                <TableRow
                  key={l.agente ? "agente" : (l.user_id ?? "sem_atendente")}
                  className="max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:py-2"
                >
                  <TableCell className="font-medium max-md:col-span-2 max-md:p-0">
                    {l.agente ? t("Agente de IA") : l.user_id ? (l.nome ?? t("Atendente")) : t("Sem atendente")}
                    {l.user_id && l.user_id === currentUserId ? <span className="text-muted-foreground"> {t("(você)")}</span> : null}
                  </TableCell>
                  <TableCell data-rotulo={t("Auditados")} className={CELULA_DE_NUMERO}>
                    {l.auditados}
                  </TableCell>
                  <TableCell data-rotulo={t("Nota média")} className={`${CELULA_DE_NUMERO} font-semibold`}>
                    {Math.round(l.media)}
                  </TableCell>
                  <TableCell data-rotulo={t("Bom")} className={CELULA_DE_NUMERO}>
                    {pct(l.bom, l.auditados)}
                  </TableCell>
                  <TableCell data-rotulo={t("Regular")} className={CELULA_DE_NUMERO}>
                    {pct(l.regular, l.auditados)}
                  </TableCell>
                  <TableCell data-rotulo={t("Ruim")} className={CELULA_DE_NUMERO}>
                    {pct(l.ruim, l.auditados)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
