"use client";

import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { totalDoPapel, type Linha, type PapelDaCaixa } from "@/lib/conversas-diarias/regras";

import { CORES_DAS_SERIES, diaCurto, ESTILO_DA_DICA } from "./formato";

/** O total de cada dia empilhado por número da empresa, com a linha de leads novos. */
export function GraficoDiario({
  linhas,
  nomes,
}: {
  linhas: Linha[];
  nomes: Record<PapelDaCaixa | "outras", string>;
}) {
  const t = useT();
  const dados = linhas.map((l) => ({
    dia: l.dia,
    principal: totalDoPapel(l, "principal"),
    filipi: totalDoPapel(l, "filipi"),
    outras: totalDoPapel(l, null),
    novos: l.novos_no_dia,
  }));
  const temOutras = dados.some((d) => d.outras > 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("Conversas por dia")}</CardTitle>
      </CardHeader>
      <CardContent>
        {dados.length === 0 ? (
          <p className="text-sm text-text-muted">{t("Nenhum dia contado neste período.")}</p>
        ) : (
          <div className={`h-72 w-full ${CORES_DAS_SERIES}`} data-testid="grafico-diario">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dados} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} className="stroke-border/50" />
                <XAxis dataKey="dia" tickFormatter={diaCurto} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={36} />
                <Tooltip labelFormatter={(d) => diaCurto(String(d))} contentStyle={ESTILO_DA_DICA} cursor={{ opacity: 0.15 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span className="text-text">{v}</span>} />
                <Bar dataKey="principal" name={nomes.principal} stackId="c" maxBarSize={28} fill="var(--serie-1)" stroke="var(--color-surface)" />
                <Bar dataKey="filipi" name={nomes.filipi} stackId="c" maxBarSize={28} fill="var(--serie-2)" stroke="var(--color-surface)" />
                {temOutras && (
                  <Bar dataKey="outras" name={nomes.outras} stackId="c" maxBarSize={28} fill="var(--serie-3)" stroke="var(--color-surface)" />
                )}
                <Line dataKey="novos" name={t("Leads novos")} stroke="var(--color-text)" strokeWidth={2} dot={{ r: 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
