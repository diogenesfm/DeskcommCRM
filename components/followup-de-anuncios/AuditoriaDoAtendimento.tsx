"use client";
/**
 * Aba Auditoria: a nota de cada atendimento da semana, os achados, a próxima
 * mensagem sugerida e as sugestões de melhoria (pacote 2 do follow-up).
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { ROTULO_DO_ACHADO } from "@/lib/followup-de-anuncios/vocabulario";
import { api, type AuditoriaDaApi } from "./api";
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

function corDaNota(nota: number): string {
  if (nota >= 8) return "bg-success-bg text-success-fg";
  if (nota >= 5) return "bg-warning-bg text-warning-fg";
  return "bg-error-bg text-error-fg";
}

function semanaBr(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
}

export function AuditoriaDoAtendimento({ podeAuditar }: { podeAuditar: boolean }) {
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

  const media = dados.auditorias.length ? dados.auditorias.reduce((s, a) => s + a.nota, 0) / dados.auditorias.length : null;

  return (
    <div className="flex flex-col gap-6">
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
            {t("Nota média")}: <strong>{media.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}</strong> · {dados.auditorias.length}{" "}
            {t("conversas")}
          </span>
        ) : null}
      </div>

      {!dados.semana ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-text-muted">
          {t("Nenhuma auditoria ainda. Ligue a auditoria semanal em Configurar, ou clique em Auditar agora. Ela usa a chave da Anthropic de IA › Provedores.")}
        </p>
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
            {dados.auditorias.map((a) => (
              <li key={a.id} className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${corDaNota(a.nota)}`}>{a.nota}/10</span>
                  <Link href={`/app/inbox/${a.conversation_id}`} className="font-medium hover:underline">
                    {a.nome}
                  </Link>
                  <EtiquetaDoCanal canal={a.canal} />
                  {a.atendente ? <span className="text-xs text-text-muted">{a.atendente}</span> : null}
                  <span className="text-xs text-text-muted">
                    {t("Primeira resposta")}: {tempo(a.primeira_resposta_segundos)}
                  </span>
                </div>
                {a.resumo ? <p>{a.resumo}</p> : null}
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
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
