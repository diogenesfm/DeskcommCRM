"use client";

/**
 * Painel "Atendimento" da tela Desempenho: os seis números que dizem como a
 * equipe está atendendo (tempo de resposta no horário comercial, quem espera
 * agora, qualidade, satisfação, conversão e tarefas no prazo) e o tempo de
 * resposta por atendente.
 *
 * A conta do tempo é de `lib/horario-comercial`; aqui só se apresenta. O que
 * chegou com a empresa fechada aparece à parte e não pesa na meta de ninguém.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useAtendimentoMetrics, useSatisfacaoDoPeriodo } from "@/hooks/metrics/useAtendimentoMetrics";
import { useAuditoriaMetrics } from "@/hooks/metrics/useAuditoriaMetrics";
import type { TempoResumido } from "@/lib/horario-comercial/esperas";
import type { JanelaDeMetricas } from "@/lib/metrics/periodo-do-desempenho";
import { ErroDoPainel } from "./ErroDoPainel";

const CELULA_DE_NUMERO = "text-right tabular-nums max-md:p-0 max-md:text-left max-md:before:mr-1 max-md:before:text-muted-foreground max-md:before:content-[attr(data-rotulo)]";

interface Props {
  owner: string | null;
  janela: JanelaDeMetricas;
  canCompare: boolean;
  currentUserId: string;
}

/** Tempo de expediente em minutos e horas. `—` = não medido, nunca zero. */
export function tempoDeEspera(segundos: number | null): string {
  if (segundos === null) return "—";
  if (segundos < 60) return `${segundos} s`;
  const minutos = Math.round(segundos / 60);
  if (minutos < 60) return `${minutos} min`;
  const resto = minutos % 60;
  return `${Math.floor(minutos / 60)} h${resto ? ` ${resto} min` : ""}`;
}

function pct(n: number, total: number): string {
  return total ? `${Math.round((n / total) * 100)}%` : "—";
}

function Numero({ id, titulo, valor, children }: { id: string; titulo: string; valor: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border p-4" data-testid={`atendimento-${id}`}>
      <h3 className="text-sm text-muted-foreground">{titulo}</h3>
      <p className="text-2xl font-semibold tabular-nums">{valor}</p>
      <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">{children}</div>
    </div>
  );
}

export function AtendimentoPanel({ owner, janela, canCompare, currentUserId }: Props) {
  const t = useT();
  const tag = useTagDeIdioma();
  const titulo = canCompare ? t("Atendimento da equipe") : t("Seu atendimento");
  const { data, isLoading, isError, isFetching, refetch } = useAtendimentoMetrics(owner, janela);
  const auditoria = useAuditoriaMetrics(owner, janela);
  const satisfacao = useSatisfacaoDoPeriodo(janela, canCompare);

  if (janela === undefined || isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label={titulo}>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-48 w-full" />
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
          <ErroDoPainel mensagem={t("Erro ao carregar o atendimento.")} tentando={isFetching} onRetry={() => void refetch()} />
        </CardContent>
      </Card>
    );
  }

  const { horario, tempo, conversao, tarefas } = data.data;
  const meta = horario?.meta_minutos ?? null;
  const notas = (auditoria.data?.data.atendentes ?? []).filter((a) => !a.agente);
  const auditados = notas.reduce((s, a) => s + a.auditados, 0);
  const nota = auditados ? Math.round(notas.reduce((s, a) => s + a.media * a.auditados, 0) / auditados) : null;
  const pesquisa = satisfacao.data?.data;

  const naMeta = (r: TempoResumido) => `${pct(r.na_meta, r.total)} ${t("em até")} ${meta} min (${r.na_meta}/${r.total})`;

  return (
    <Card data-testid="painel-atendimento">
      <CardHeader>
        <CardTitle className="text-base">{titulo}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {!tempo && (
          <p className="text-sm" data-testid="atendimento-sem-horario">
            {t("O tempo de resposta aparece quando o horário comercial estiver configurado.")}{" "}
            {canCompare ? (
              <Link className="underline" href="/app/settings/atendimento#horario-comercial">
                {t("Configurar horário comercial")}
              </Link>
            ) : (
              t("Peça a quem administra a empresa.")
            )}
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {tempo && (
            <>
              <Numero id="primeira-resposta" titulo={t("1ª resposta no horário comercial")} valor={tempoDeEspera(tempo.primeira.mediana_segundos)}>
                <span>{naMeta(tempo.primeira)}</span>
                <span>
                  {t("Respostas seguintes")}: {tempoDeEspera(tempo.seguintes.mediana_segundos)}
                  {tempo.seguintes.total > 0 && ` · ${naMeta(tempo.seguintes)}`}
                </span>
              </Numero>
              <Numero id="sem-resposta" titulo={t("Sem resposta agora")} valor={String(tempo.agora.sem_resposta)}>
                <span>
                  {tempo.agora.acima_da_meta} {t("acima da meta")} · {t("maior espera")}: {tempoDeEspera(tempo.agora.maior_espera_segundos)}
                </span>
                <span>
                  {t("Chegaram fora do horário e seguem sem resposta após 1 h de abertura")}: {tempo.agora.fora_do_horario_sem_resposta}
                </span>
                <span>
                  {t("No período, passaram da 1ª hora")}: {tempo.fora_do_horario.passaram_da_primeira_hora}/{tempo.fora_do_horario.recebidas}
                </span>
              </Numero>
            </>
          )}
          <Numero id="qualidade" titulo={t("Qualidade (auditoria)")} valor={nota === null ? "—" : `${nota}/100`}>
            <span>
              {auditoria.isError
                ? t("Erro ao carregar as notas da auditoria.")
                : `${auditados} ${auditados === 1 ? t("atendimento auditado") : t("atendimentos auditados")}`}
            </span>
          </Numero>
          {canCompare && (
            <Numero
              id="satisfacao"
              titulo={t("Satisfação do cliente")}
              valor={pesquisa?.media == null ? "—" : `${pesquisa.media.toLocaleString(tag, { maximumFractionDigits: 1 })}/5`}
            >
              <span>
                {satisfacao.isError
                  ? t("Não foi possível calcular a satisfação.")
                  : `${pesquisa?.respostas ?? 0}/${pesquisa?.pedidos ?? 0} ${t("responderam à pesquisa")}`}
              </span>
              {owner && <span>{t("Da empresa toda: a pesquisa não é por atendente.")}</span>}
            </Numero>
          )}
          <Numero id="conversao" titulo={t("Novos contatos que compraram")} valor={pct(conversao.compraram, conversao.novos)}>
            <span>
              {conversao.novos} {t("novos")} · {conversao.agendaram} {t("agendaram")} · {conversao.com_proposta} {t("com proposta")} ·{" "}
              {conversao.compraram} {t("compraram")}
            </span>
          </Numero>
          <Numero id="tarefas" titulo={t("Tarefas feitas no prazo")} valor={pct(tarefas.no_prazo, tarefas.com_prazo)}>
            <span>
              {tarefas.no_prazo}/{tarefas.com_prazo} {t("com prazo no período")} · {tarefas.em_atraso} {t("em atraso")}
            </span>
          </Numero>
        </div>

        {tempo && tempo.atendentes.length > 0 && (
          <Table className="max-md:block">
            <TableHeader className="max-md:hidden">
              <TableRow>
                <TableHead>{t("Atendente")}</TableHead>
                <TableHead className="text-right">{t("Atendimentos")}</TableHead>
                <TableHead className="text-right">{t("1ª resposta")}</TableHead>
                <TableHead className="text-right">{t("Na meta")}</TableHead>
                <TableHead className="text-right">{t("Respostas seguintes")}</TableHead>
                <TableHead className="text-right">{t("Sem resposta agora")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="max-md:block">
              {tempo.atendentes.map((a) => (
                <TableRow key={a.user_id ?? "sem_atendente"} className="max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:py-2">
                  <TableCell className="font-medium max-md:col-span-2 max-md:p-0">
                    {a.user_id ? (a.nome ?? t("Atendente")) : t("Sem atendente")}
                    {a.user_id && a.user_id === currentUserId ? <span className="text-muted-foreground"> {t("(você)")}</span> : null}
                  </TableCell>
                  <TableCell data-rotulo={t("Atendimentos")} className={CELULA_DE_NUMERO}>
                    {a.primeira.total}
                  </TableCell>
                  <TableCell data-rotulo={t("1ª resposta")} className={CELULA_DE_NUMERO}>
                    {tempoDeEspera(a.primeira.mediana_segundos)}
                  </TableCell>
                  <TableCell data-rotulo={t("Na meta")} className={`${CELULA_DE_NUMERO} font-semibold`}>
                    {pct(a.primeira.na_meta, a.primeira.total)}
                  </TableCell>
                  <TableCell data-rotulo={t("Respostas seguintes")} className={CELULA_DE_NUMERO}>
                    {tempoDeEspera(a.seguintes.mediana_segundos)}
                  </TableCell>
                  <TableCell data-rotulo={t("Sem resposta agora")} className={CELULA_DE_NUMERO}>
                    {a.sem_resposta}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {tempo && (
          <p className="text-xs text-muted-foreground">
            {t(
              "Os tempos são a mediana e contam só dentro do horário comercial, para respostas de pessoas (no CRM ou pelo celular). Mensagem recebida fora do horário não entra na meta. Resposta do agente de IA não conta para a equipe.",
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
