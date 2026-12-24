"use client";

import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useT } from "@/hooks/i18n/useT";
import { resumoPorMes, type Linha, type MetricaDoMes } from "@/lib/conversas-diarias/regras";

import { CORES_DAS_SERIES, ESTILO_DA_DICA, mesCurto } from "./formato";

const umaCasa = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

/** Total e média por dia útil de cada mês, o mês mais recente à esquerda. */
export function VisaoMensal({ linhas }: { linhas: Linha[] }) {
  const t = useT();
  const meses = resumoPorMes(linhas);
  if (!meses.length) return null;
  const metricas: Array<[MetricaDoMes, string]> = [
    ["total", t("Conversas")],
    ["novos_no_dia", t("Leads novos")],
    ["aguardando_atendimento", t("Aguardando atendimento")],
    ["em_followup", t("Em follow-up")],
    ["fechados", t("Fechados")],
    ["instagram_manual", "Instagram"],
  ];
  const barras = meses.map((m) => ({ mes: mesCurto(m.mes), media: m.valores.total.media }));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("Por mês")}</CardTitle>
        <p className="text-xs text-text-muted">
          {t("Total do mês e média por dia útil (segunda a sexta). O mês mais recente fica à esquerda.")}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className={`h-44 w-full ${CORES_DAS_SERIES}`} data-testid="grafico-mensal">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barras} margin={{ top: 18, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} className="stroke-border/50" />
              <XAxis dataKey="mes" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={36} />
              <Tooltip formatter={(v) => umaCasa(Number(v))} contentStyle={ESTILO_DA_DICA} cursor={{ opacity: 0.15 }} />
              <Bar dataKey="media" name={t("Conversas por dia útil")} fill="var(--serie-1)" maxBarSize={48} radius={[4, 4, 0, 0]}>
                <LabelList dataKey="media" position="top" fontSize={11} className="fill-text" formatter={(v) => umaCasa(Number(v))} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="overflow-x-auto">
          <Table data-testid="tabela-mensal">
            <TableHeader>
              <TableRow>
                <TableHead>{t("Mês")}</TableHead>
                {meses.map((m) => (
                  <TableHead key={m.mes} className="text-right">
                    {mesCurto(m.mes)}
                    <span className="block text-xs font-normal">
                      {m.dias_uteis} {t("dias úteis")}
                    </span>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {metricas.map(([chave, rotulo]) => (
                <TableRow key={chave}>
                  <TableCell>{rotulo}</TableCell>
                  {meses.map((m) => {
                    const { total, media } = m.valores[chave];
                    return (
                      <TableCell key={m.mes} className="text-right tabular-nums">
                        {total ?? "–"}
                        {media !== null && (
                          <span className="block text-xs text-text-muted">
                            {umaCasa(media)} {t("por dia útil")}
                          </span>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
