"use client";

/**
 * Os números das conversas de cada dia: cartões do último dia fechado, gráfico,
 * meses e a tabela onde a pessoa anota o Instagram e a observação.
 */
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { AGUARDANDO_EM_ALERTA, diaUtilAnterior, type Linha, type PapelDaCaixa } from "@/lib/conversas-diarias/regras";

import { Acoes } from "./Acoes";
import { GraficoDiario } from "./GraficoDiario";
import { ListaDoDia } from "./ListaDoDia";
import { TabelaDiaria } from "./TabelaDiaria";
import { VisaoMensal } from "./VisaoMensal";
import { diaCurto } from "./formato";

const PERIODOS = [7, 30, 90] as const;

function recuar(dia: string, dias: number): string {
  return new Date(Date.parse(`${dia}T00:00:00Z`) - dias * 86_400_000).toISOString().slice(0, 10);
}

export function ConversasDiarias({
  linhas,
  hoje,
  fuso,
  isAdmin,
}: {
  linhas: Linha[];
  hoje: string;
  fuso: string;
  isAdmin: boolean;
}) {
  const t = useT();
  const [periodo, setPeriodo] = useState({ de: recuar(hoje, 29), ate: hoje });
  const visiveis = useMemo(
    () => linhas.filter((l) => l.dia >= periodo.de && l.dia <= periodo.ate),
    [linhas, periodo],
  );
  const fechado = linhas.filter((l) => !l.parcial).at(-1) ?? null;

  /** O nome mais recente de cada número: renomear a conexão não parte a série em duas. */
  const nomes = useMemo(() => {
    const n: Record<PapelDaCaixa | "outras", string> = { principal: "Principal", filipi: "Filipi", outras: t("Outras") };
    for (const l of linhas) for (const c of l.por_caixa) if (c.papel) n[c.papel] = c.nome;
    return n;
  }, [linhas, t]);

  return (
    <>
      {fechado ? (
        <Cartoes linha={fechado} anterior={diaUtilAnterior(linhas, fechado.dia)} />
      ) : (
        <p className="text-sm text-text-muted">
          {t("Nenhum dia fechado ainda. Use Recalcular para contar os dias que já passaram.")}
        </p>
      )}
      {fechado && <ListaDoDia dia={fechado.dia} linhas={linhas} />}

      <div className="flex flex-wrap items-end gap-2" role="group" aria-label={t("Período")}>
        {PERIODOS.map((d) => {
          const de = recuar(hoje, d - 1);
          const ativo = periodo.de === de && periodo.ate === hoje;
          return (
            <Button
              key={d}
              size="sm"
              variant={ativo ? "default" : "outline"}
              aria-pressed={ativo}
              onClick={() => setPeriodo({ de, ate: hoje })}
            >
              {d} {t("dias")}
            </Button>
          );
        })}
        <Input
          type="date"
          aria-label={t("De")}
          className="h-9 w-40"
          value={periodo.de}
          max={periodo.ate}
          onChange={(e) => e.target.value && setPeriodo({ ...periodo, de: e.target.value })}
        />
        <Input
          type="date"
          aria-label={t("Até")}
          className="h-9 w-40"
          value={periodo.ate}
          min={periodo.de}
          max={hoje}
          onChange={(e) => e.target.value && setPeriodo({ ...periodo, ate: e.target.value })}
        />
        <Acoes periodo={periodo} isAdmin={isAdmin} />
      </div>

      <GraficoDiario linhas={visiveis} nomes={nomes} />
      <VisaoMensal linhas={linhas} />
      <TabelaDiaria linhas={visiveis} nomes={nomes} fuso={fuso} />
    </>
  );
}

function Cartoes({ linha, anterior }: { linha: Linha; anterior: Linha | null }) {
  const t = useT();
  const emAlerta = (linha.aguardando_atendimento ?? 0) >= AGUARDANDO_EM_ALERTA;
  const cartoes = [
    { chave: "total", rotulo: t("Conversas"), detalhe: linha.pessoas === null ? null : `${linha.pessoas} ${t("pessoas")}` },
    {
      chave: "novos_no_dia",
      rotulo: t("Leads novos"),
      detalhe: linha.responderam_contato ? `${linha.responderam_contato} ${t("responderam ao nosso contato")}` : null,
    },
    { chave: "aguardando_atendimento", rotulo: t("Aguardando atendimento"), detalhe: emAlerta ? t("Precisa de atenção") : null },
    { chave: "em_followup", rotulo: t("Em follow-up"), detalhe: linha.em_followup === null ? t("Não medido") : null },
    { chave: "fechados", rotulo: t("Fechados"), detalhe: null },
  ] as const;

  return (
    <section aria-label={t("Último dia fechado")} className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">
        {t("Último dia fechado")}: {diaCurto(linha.dia)}
      </h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {cartoes.map(({ chave, rotulo, detalhe }) => {
          const alerta = chave === "aguardando_atendimento" && emAlerta;
          const valor = linha[chave];
          const antes = anterior?.[chave] ?? null;
          const delta = valor === null || antes === null ? null : valor - antes;
          return (
            <Card
              key={chave}
              data-testid={`cartao-${chave}`}
              data-alerta={alerta || undefined}
              className={`flex flex-col gap-1 p-4 ${alerta ? "border-warning bg-warning-bg" : ""}`}
            >
              <span className="text-xs text-text-muted">{rotulo}</span>
              <strong className="text-3xl font-semibold tracking-tight">{valor ?? "–"}</strong>
              {detalhe && <span className={`text-xs ${alerta ? "font-medium text-warning-fg" : "text-text-muted"}`}>{detalhe}</span>}
              {delta !== null && anterior && (
                <span className="text-xs text-text-muted">
                  {delta > 0 ? `+${delta}` : delta} {t("contra")} {diaCurto(anterior.dia)}
                </span>
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
