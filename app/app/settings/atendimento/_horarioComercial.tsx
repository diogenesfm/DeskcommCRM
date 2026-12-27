"use client";

/**
 * O horário comercial da empresa e a meta de resposta. É a régua do tempo de
 * resposta na tela Desempenho e na auditoria: fora dele, nada é contado.
 *
 * Salva no botão: são vários campos que só fazem sentido juntos. Gravar é de
 * quem administra (a rota cobra `admin`).
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { apiClient } from "@/lib/api/client";
import { horarioComercialSchema, type HorarioComercial, type PeriodoFechado } from "@/lib/horario-comercial/horario";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const PADRAO = { abre: "09:00", fecha: "18:00" };
/** Ponto de partida do formulário; só vale depois de salvo. */
const SUGESTAO: HorarioComercial = {
  dias: [null, PADRAO, PADRAO, PADRAO, PADRAO, PADRAO, null],
  fecha_em_feriado: true,
  meta_minutos: 15,
};

export function HorarioComercialForm({
  inicial,
  idioma,
  podeMudar,
}: {
  /** `null` = ainda não configurado. */
  inicial: HorarioComercial | null;
  idioma: Idioma;
  /** Espelha o `admin` que a rota cobra. Cortesia, não autorização. */
  podeMudar: boolean;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  /** Da segunda ao domingo, como a semana de trabalho; o índice é o do banco (domingo 0). */
  const semana: Array<[number, string]> = [
    [1, t("Segunda-feira")],
    [2, t("Terça-feira")],
    [3, t("Quarta-feira")],
    [4, t("Quinta-feira")],
    [5, t("Sexta-feira")],
    [6, t("Sábado")],
    [0, t("Domingo")],
  ];
  const router = useRouter();
  const partida = inicial ?? SUGESTAO;
  const [dias, setDias] = useState(partida.dias);
  const [feriado, setFeriado] = useState(partida.fecha_em_feriado);
  const [periodos, setPeriodos] = useState<PeriodoFechado[]>(partida.periodos_fechados ?? []);
  const [meta, setMeta] = useState(String(partida.meta_minutos));
  const [isPending, startTransition] = useTransition();
  const travado = isPending || !podeMudar;

  const valido = horarioComercialSchema.safeParse({
    dias,
    fecha_em_feriado: feriado,
    periodos_fechados: periodos,
    meta_minutos: meta.trim() === "" ? NaN : Number(meta),
  });

  function mudarDia(dia: number, valor: HorarioComercial["dias"][number]) {
    setDias((atual) => atual.map((d, i) => (i === dia ? valor : d)));
  }

  function mudarPeriodo(indice: number, valor: Partial<PeriodoFechado>) {
    setPeriodos((atual) => atual.map((p, i) => (i === indice ? { ...p, ...valor } : p)));
  }

  function salvar() {
    if (!valido.success) return;
    startTransition(async () => {
      try {
        await apiClient.patch("/api/v1/settings/atendimento/horario", valido.data);
        toast.success(t("Horário comercial salvo."));
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? t(err.message) : t("Não consegui salvar agora."));
      }
    });
  }

  return (
    <Card className="scroll-mt-20 p-6" id="horario-comercial" data-testid="horario-comercial">
      <h2 className="text-sm font-medium">{t("Horário comercial e meta de resposta")}</h2>
      <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
        {t(
          "O tempo de resposta da equipe, no Desempenho e na auditoria, conta só dentro deste horário. Mensagem de cliente que chega fora dele não entra na meta. Não muda quando a equipe ou a IA podem responder.",
        )}
      </p>
      {inicial === null && (
        <p className="mt-2 text-xs" data-testid="horario-comercial-nao-configurado">
          {t("Ainda não configurado: confira a sugestão abaixo e salve.")}
        </p>
      )}

      <ul className="mt-4 flex max-w-xl flex-col gap-2">
        {semana.map(([dia, rotuloDoDia]) => {
          const e = dias[dia] ?? null;
          return (
            <li key={dia} className="flex min-h-10 flex-wrap items-center gap-3">
              <Switch
                id={`horario_dia_${dia}`}
                checked={e !== null}
                disabled={travado}
                onCheckedChange={(aberto) => mudarDia(dia, aberto ? PADRAO : null)}
              />
              <Label htmlFor={`horario_dia_${dia}`} className="w-28">
                {rotuloDoDia}
              </Label>
              {e ? (
                <span className="flex items-center gap-2">
                  <Input
                    type="time"
                    className="w-28"
                    aria-label={`${rotuloDoDia}: ${t("abre às")}`}
                    value={e.abre}
                    disabled={travado}
                    onChange={(ev) => mudarDia(dia, { ...e, abre: ev.target.value })}
                  />
                  <span className="text-xs text-muted-foreground">{t("até")}</span>
                  <Input
                    type="time"
                    className="w-28"
                    aria-label={`${rotuloDoDia}: ${t("fecha às")}`}
                    value={e.fecha}
                    disabled={travado}
                    onChange={(ev) => mudarDia(dia, { ...e, fecha: ev.target.value })}
                  />
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">{t("Fechado")}</span>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-4 flex items-center gap-3">
        <Switch id="horario_feriado" checked={feriado} disabled={travado} onCheckedChange={setFeriado} />
        <Label htmlFor="horario_feriado">{t("Fechado em feriado nacional")}</Label>
      </div>

      <div className="mt-4 flex flex-col gap-2" data-testid="horario-periodos-fechados">
        <p className="text-sm font-medium">{t("Recesso e férias coletivas")}</p>
        <p className="max-w-2xl text-xs text-muted-foreground">
          {t("Estes dias contam como fechados, do primeiro ao último, mesmo que a IA atenda neles.")}
        </p>
        {periodos.map((p, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              className="w-40"
              aria-label={`${t("Período fechado")} ${i + 1}: ${t("primeiro dia")}`}
              value={p.de}
              disabled={travado}
              onChange={(ev) => mudarPeriodo(i, { de: ev.target.value })}
            />
            <span className="text-xs text-muted-foreground">{t("até")}</span>
            <Input
              type="date"
              className="w-40"
              aria-label={`${t("Período fechado")} ${i + 1}: ${t("último dia")}`}
              value={p.ate}
              disabled={travado}
              onChange={(ev) => mudarPeriodo(i, { ate: ev.target.value })}
            />
            {podeMudar && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={travado}
                aria-label={`${t("Remover")}: ${t("Período fechado")} ${i + 1}`}
                onClick={() => setPeriodos((atual) => atual.filter((_, j) => j !== i))}
              >
                {t("Remover")}
              </Button>
            )}
          </div>
        ))}
        {podeMudar && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            disabled={travado || periodos.length >= 50}
            onClick={() => setPeriodos((atual) => [...atual, { de: "", ate: "" }])}
          >
            {t("Adicionar período fechado")}
          </Button>
        )}
      </div>

      <div className="mt-4 flex flex-col gap-1">
        <Label htmlFor="horario_meta">{t("Meta de resposta (minutos)")}</Label>
        <Input
          id="horario_meta"
          type="number"
          min={1}
          max={1440}
          className="w-28"
          value={meta}
          disabled={travado}
          onChange={(ev) => setMeta(ev.target.value)}
        />
      </div>

      {!valido.success && (
        <p role="alert" className="mt-3 text-xs text-destructive">
          {t("Horário inválido: confira os dias, as horas, os períodos fechados e a meta.")}
        </p>
      )}
      {podeMudar ? (
        <Button className="mt-4" disabled={travado || !valido.success} onClick={salvar}>
          {t("Salvar horário")}
        </Button>
      ) : (
        <p className="mt-4 text-xs text-muted-foreground">{t("Só um administrador da organização pode mudar esta opção.")}</p>
      )}
    </Card>
  );
}
