"use client";
/**
 * Aba Auditoria: a nota de cada atendimento da semana (0 a 100, por critério,
 * com a revisão do gestor), o resumo por atendente, os achados, a próxima
 * mensagem sugerida e as sugestões de melhoria (seção 3 e 3.1 do desenho).
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { faixaDaNota, ROTULO_DA_FAIXA, ROTULO_DO_CRITERIO, type Faixa } from "@/lib/followup-de-anuncios/criterios";
import { ROTULO_DO_ACHADO } from "@/lib/followup-de-anuncios/vocabulario";
import { api, type AuditoriaDaApi, type ConfigDaApi } from "./api";
import { ChaveDaAuditoria } from "./ChaveDaAuditoria";
import { EtiquetaDoCanal } from "./ListaDoFollowup";
import { CLASSE_DO_SELECT } from "./SeletorDeSituacao";

function tempo(segundos: number | null): string {
  if (segundos === null) return "-";
  if (segundos < 60) return `${segundos} s`;
  const min = Math.round(segundos / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h ${min % 60} min`;
}

const COR_DA_FAIXA: Record<Faixa, string> = {
  bom: "bg-success-bg text-success-fg",
  regular: "bg-warning-bg text-warning-fg",
  ruim: "bg-error-bg text-error-fg",
};

type Auditoria = AuditoriaDaApi["auditorias"][number];

/** A nota que vale: a revisada pelo gestor, se houver; senão a da IA. */
function notaQueVale(a: Auditoria): number {
  return a.nota_revisada ?? a.nota_final;
}

interface ResumoDoAtendente {
  nome: string;
  auditados: number;
  media: number;
  faixas: Record<Faixa, number>;
}

function resumoPorAtendente(auditorias: Auditoria[], semNome: string, agente: string): ResumoDoAtendente[] {
  const grupos = new Map<string, ResumoDoAtendente & { soma: number }>();
  for (const a of auditorias) {
    const nome = a.autor === "agente" ? agente : (a.atendente ?? semNome);
    const g = grupos.get(nome) ?? { nome, auditados: 0, media: 0, soma: 0, faixas: { bom: 0, regular: 0, ruim: 0 } };
    const nota = notaQueVale(a);
    g.auditados++;
    g.soma += nota;
    g.faixas[faixaDaNota(nota)]++;
    grupos.set(nome, g);
  }
  return [...grupos.values()]
    .map(({ soma, ...g }) => ({ ...g, media: soma / g.auditados }))
    .sort((a, b) => b.media - a.media);
}

function pct(n: number, total: number): string {
  return total ? `${Math.round((n / total) * 100)}%` : "-";
}

function Revisao({ a, aoSalvar }: { a: Auditoria; aoSalvar: () => Promise<void> }) {
  const t = useT();
  const [aberta, setAberta] = useState(false);
  const [nota, setNota] = useState(String(a.nota_revisada ?? a.nota_final));
  const [motivo, setMotivo] = useState(a.nota_revisada !== null ? (a.motivo_da_revisao ?? "") : "");
  const [salvando, setSalvando] = useState(false);

  const enviar = async (corpo: { nota: number; motivo: string } | { nota: null }) => {
    setSalvando(true);
    try {
      await api.revisarNota(a.id, corpo);
      setAberta(false);
      await aoSalvar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setSalvando(false);
    }
  };

  if (!aberta) {
    return (
      <Button size="sm" variant="ghost" className="h-7 self-start" onClick={() => setAberta(true)}>
        {a.nota_revisada !== null ? t("Alterar revisão") : t("Revisar nota")}
      </Button>
    );
  }
  const valor = Number(nota);
  const valida = Number.isInteger(valor) && valor >= 0 && valor <= 100 && motivo.trim().length > 0;
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-md border border-border p-2">
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Nota (0 a 100)")}
        <Input type="number" min={0} max={100} className="h-8 w-24" value={nota} onChange={(e) => setNota(e.target.value)} />
      </label>
      <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-xs text-text-muted">
        {t("Motivo")}
        <Input className="h-8" maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      </label>
      <Button size="sm" className="h-8" disabled={!valida || salvando} onClick={() => void enviar({ nota: valor, motivo: motivo.trim() })}>
        {t("Salvar")}
      </Button>
      {a.nota_revisada !== null ? (
        <Button size="sm" variant="outline" className="h-8" disabled={salvando} onClick={() => void enviar({ nota: null })}>
          {t("Voltar à nota da IA")}
        </Button>
      ) : null}
      <Button size="sm" variant="ghost" className="h-8" onClick={() => setAberta(false)}>
        {t("Cancelar")}
      </Button>
    </div>
  );
}

function semanaBr(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
}

export function AuditoriaDoAtendimento({ config, aoSalvarConfig }: { config: ConfigDaApi; aoSalvarConfig: (c: ConfigDaApi) => void }) {
  const podeAuditar = config.pode_editar;
  const t = useT();
  const [semana, setSemana] = useState<string | undefined>(undefined);
  const [dados, setDados] = useState<AuditoriaDaApi | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [rodando, setRodando] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setErro(null);
      setDados(await api.auditoria(semana));
    } catch (e) {
      setErro(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  }, [semana, t]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const auditar = async () => {
    setRodando(true);
    try {
      const r = await api.auditarAgora();
      toast.success(`${t("Auditoria concluída")}: ${r.auditadas} ${t("conversas")}, ${r.sugestoes} ${t("sugestões")}.`);
      setSemana(r.semana);
      await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setRodando(false);
    }
  };

  const marcar = async (id: string, status: "nova" | "feita" | "descartada") => {
    try {
      await api.sugestao(id, status);
      await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  };

  if (erro) return <p className="text-sm text-destructive">{erro}</p>;
  if (!dados) return <p className="text-sm text-text-muted">{t("Carregando…")}</p>;

  const media = dados.auditorias.length ? dados.auditorias.reduce((s, a) => s + notaQueVale(a), 0) / dados.auditorias.length : null;
  const faixas: Record<Faixa, number> = { bom: 0, regular: 0, ruim: 0 };
  for (const a of dados.auditorias) faixas[faixaDaNota(notaQueVale(a))]++;
  const porAtendente = resumoPorAtendente(dados.auditorias, t("Sem atendente"), t("Agente de IA"));

  return (
    <div className="flex flex-col gap-6">
      <ChaveDaAuditoria config={config} aoSalvar={aoSalvarConfig} />
      <div className="flex flex-wrap items-center gap-3">
        {dados.semanas.length ? (
          <label className="flex items-center gap-2 text-sm">
            {t("Semana de")}
            <select className={CLASSE_DO_SELECT} value={dados.semana ?? ""} onChange={(e) => setSemana(e.target.value)}>
              {dados.semanas.map((s) => (
                <option key={s} value={s}>
                  {semanaBr(s)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {podeAuditar ? (
          <Button size="sm" disabled={rodando} onClick={() => void auditar()}>
            {rodando ? t("Auditando… pode levar alguns minutos") : t("Auditar agora")}
          </Button>
        ) : null}
        {media !== null ? (
          <span className="text-sm text-text-muted">
            {t("Nota média")}: <strong>{Math.round(media)}/100</strong> · {dados.auditorias.length} {t("conversas")} ·{" "}
            <span className="text-success">
              {faixas.bom} {t(ROTULO_DA_FAIXA.bom).toLowerCase()}
            </span>{" "}
            ·{" "}
            <span className="text-warning">
              {faixas.regular} {t(ROTULO_DA_FAIXA.regular).toLowerCase()}
            </span>{" "}
            ·{" "}
            <span className="text-destructive">
              {faixas.ruim} {t(ROTULO_DA_FAIXA.ruim).toLowerCase()}
            </span>
          </span>
        ) : null}
      </div>

      {!dados.semana ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-text-muted">
          {t("Nenhuma auditoria ainda. Escreva o playbook na aba Playbook, ligue a auditoria semanal em Configurar ou clique em Auditar agora. O provedor e o modelo saem de IA › Provedores, no ponto \"Auditar o atendimento\".")}
        </p>
      ) : null}

      {porAtendente.length ? (
        <section className="flex flex-col gap-2 rounded-lg border border-border p-4">
          <h2 className="font-semibold">{t("Por atendente")}</h2>
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-text-muted">
              <tr>
                <th className="py-1 pr-3 font-medium">{t("Atendente")}</th>
                <th className="py-1 pr-3 font-medium">{t("Auditados")}</th>
                <th className="py-1 pr-3 font-medium">{t("Nota média")}</th>
                <th className="py-1 pr-3 font-medium">{t(ROTULO_DA_FAIXA.bom)}</th>
                <th className="py-1 pr-3 font-medium">{t(ROTULO_DA_FAIXA.regular)}</th>
                <th className="py-1 font-medium">{t(ROTULO_DA_FAIXA.ruim)}</th>
              </tr>
            </thead>
            <tbody>
              {porAtendente.map((g) => (
                <tr key={g.nome} className="border-t border-border">
                  <td className="py-1 pr-3">{g.nome}</td>
                  <td className="py-1 pr-3">{g.auditados}</td>
                  <td className="py-1 pr-3 font-semibold">{Math.round(g.media)}</td>
                  <td className="py-1 pr-3">{pct(g.faixas.bom, g.auditados)}</td>
                  <td className="py-1 pr-3">{pct(g.faixas.regular, g.auditados)}</td>
                  <td className="py-1">{pct(g.faixas.ruim, g.auditados)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {dados.sugestoes.length ? (
        <section className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <h2 className="font-semibold">{t("Sugestões de melhoria")}</h2>
          <ol className="flex flex-col gap-3">
            {dados.sugestoes.map((s) => (
              <li key={s.id} className={`flex flex-col gap-1 ${s.status !== "nova" ? "opacity-60" : ""}`}>
                <span className="font-medium">
                  {s.titulo}
                  {s.status === "feita" ? ` · ${t("feita")}` : s.status === "descartada" ? ` · ${t("descartada")}` : ""}
                </span>
                <p className="whitespace-pre-line text-sm">{s.texto}</p>
                <div className="flex gap-2">
                  {s.status === "nova" ? (
                    <>
                      <Button size="sm" variant="outline" className="h-7" onClick={() => void marcar(s.id, "feita")}>
                        {t("Marcar como feita")}
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7" onClick={() => void marcar(s.id, "descartada")}>
                        {t("Descartar")}
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="ghost" className="h-7" onClick={() => void marcar(s.id, "nova")}>
                      {t("Reabrir")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {dados.auditorias.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">{t("Atendimentos auditados")}</h2>
          <ul className="flex flex-col gap-2">
            {[...dados.auditorias].sort((x, y) => notaQueVale(x) - notaQueVale(y)).map((a) => (
              <li key={a.id} className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${COR_DA_FAIXA[faixaDaNota(notaQueVale(a))]}`}>
                    {notaQueVale(a)}/100 · {t(ROTULO_DA_FAIXA[faixaDaNota(notaQueVale(a))])}
                  </span>
                  {a.nota_revisada !== null ? (
                    <span className="text-xs text-text-muted">
                      {t("revisada")} ({t("IA")}: {a.nota_final})
                    </span>
                  ) : null}
                  <Link href={`/app/inbox/${a.conversation_id}`} className="font-medium hover:underline">
                    {a.nome}
                  </Link>
                  <EtiquetaDoCanal canal={a.canal} />
                  {a.autor === "agente" ? (
                    <span className="text-xs text-text-muted">{t("Agente de IA")}</span>
                  ) : a.atendente ? (
                    <span className="text-xs text-text-muted">
                      {a.atendente}
                      {a.autor === "misto" ? ` + ${t("Agente de IA")}` : ""}
                    </span>
                  ) : null}
                  <span className="text-xs text-text-muted">
                    {t("Primeira resposta")}: {tempo(a.primeira_resposta_segundos)}
                  </span>
                </div>
                {a.resumo ? <p>{a.resumo}</p> : null}
                {a.criterios.length ? (
                  <ul className="grid gap-1 sm:grid-cols-2">
                    {a.criterios.map((k) => (
                      <li key={k.criterio} className="text-xs">
                        <span className="font-medium">
                          {t(ROTULO_DO_CRITERIO[k.criterio] ?? k.criterio)}: {k.nota}/10
                        </span>
                        {k.justificativa ? <span className="text-text-muted"> · {k.justificativa}</span> : null}
                        {k.evidencias?.length ? (
                          <span className="text-text-muted">
                            {" "}
                            ({k.evidencias.length} {k.evidencias.length === 1 ? t("mensagem") : t("mensagens")})
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {a.nota_revisada !== null && a.motivo_da_revisao ? (
                  <p className="text-xs">
                    <span className="font-medium">{t("Motivo da revisão")}:</span> {a.motivo_da_revisao}
                  </p>
                ) : null}
                {a.achados.length ? (
                  <ul className="flex flex-col gap-1">
                    {a.achados.map((x, i) => (
                      <li key={i} className="text-xs">
                        <span className={x.tipo === "ponto_forte" ? "font-medium text-success" : "font-medium text-warning"}>
                          {ROTULO_DO_ACHADO[x.tipo] ?? x.tipo}:
                        </span>{" "}
                        {x.texto}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {a.proxima_mensagem ? (
                  <p className="rounded-md bg-muted px-2 py-1 text-xs">
                    <span className="font-medium">{t("Próxima mensagem sugerida")}:</span> {a.proxima_mensagem}
                  </p>
                ) : null}
                <Revisao a={a} aoSalvar={carregar} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
