"use client";
/**
 * Aba Relatório: contatos recebidos, vendas, taxa e receita por período, por
 * canal, e para onde foram os contatos.
 */
import { useCallback, useEffect, useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { DESTINOS, ROTULO_DO_DESTINO } from "@/lib/followup-de-anuncios/baldes";
import { CANAIS, ROTULO_DO_CANAL, type FiltroDeCanal } from "@/lib/followup-de-anuncios/vocabulario";
import { api, reais, type Periodo, type RelatorioDaApi } from "./api";
import { CLASSE_DO_SELECT } from "./SeletorDeSituacao";

function taxa(vendas: number, contatos: number): string {
  if (!contatos || !vendas) return "-";
  return `${((vendas / contatos) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}

export function RelatorioDoFollowup({ canal, periodo }: { canal: FiltroDeCanal; periodo: Periodo }) {
  const t = useT();
  const [agrupar, setAgrupar] = useState<"dia" | "semana" | "mes">("semana");
  const [rel, setRel] = useState<RelatorioDaApi | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      setErro(null);
      setRel(await api.relatorio(canal, periodo, agrupar));
    } catch (e) {
      setErro(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  }, [canal, periodo, agrupar, t]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (erro) return <p className="text-sm text-destructive">{erro}</p>;
  if (!rel) return <p className="text-sm text-text-muted">{t("Carregando…")}</p>;
  const totalDestinos = DESTINOS.reduce((s, d) => s + rel.destinos[d], 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-border p-4">
          <div className="text-2xl font-semibold">{rel.resumo.contatos}</div>
          <div className="text-sm text-text-muted">{t("Contatos recebidos")}</div>
        </div>
        <div className="rounded-lg border border-border p-4">
          <div className="text-2xl font-semibold">{rel.resumo.vendas}</div>
          <div className="text-sm text-text-muted">{t("Vendas efetuadas")}</div>
        </div>
        <div className="rounded-lg border border-border p-4">
          <div className="text-2xl font-semibold">{taxa(rel.resumo.vendas, rel.resumo.contatos)}</div>
          <div className="text-sm text-text-muted">{t("Taxa de conversão")}</div>
        </div>
        <div className="rounded-lg border border-border p-4">
          <div className="text-2xl font-semibold">{rel.resumo.receita_cents ? reais(rel.resumo.receita_cents) : "-"}</div>
          <div className="text-sm text-text-muted">{t("Receita registrada")}</div>
        </div>
      </div>

      <section className="flex flex-col gap-3 rounded-lg border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{t("Evolução por período")}</h2>
          <select aria-label={t("Agrupar por")} className={CLASSE_DO_SELECT} value={agrupar} onChange={(e) => setAgrupar(e.target.value as typeof agrupar)}>
            <option value="dia">{t("Dias")}</option>
            <option value="semana">{t("Semanas")}</option>
            <option value="mes">{t("Meses")}</option>
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-text-muted">
              <tr>
                <th className="py-1 pr-4">{t("Período")}</th>
                <th className="py-1 pr-4">{t("Contatos")}</th>
                <th className="py-1 pr-4">{t("Vendas")}</th>
                <th className="py-1 pr-4">{t("Taxa")}</th>
                <th className="py-1">{t("Receita")}</th>
              </tr>
            </thead>
            <tbody>
              {rel.linhas.map((l) => (
                <tr key={l.chave} className="border-t border-border">
                  <td className="py-1 pr-4">
                    {l.rotulo}
                    {l.incompleto ? "*" : ""}
                  </td>
                  <td className="py-1 pr-4">{l.contatos}</td>
                  <td className="py-1 pr-4">{l.vendas}</td>
                  <td className="py-1 pr-4">{taxa(l.vendas, l.contatos)}</td>
                  <td className="py-1">{l.receita_cents ? reais(l.receita_cents) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-text-muted">
          {t("Contatos são as conversas novas do período. Vendas e receita são as marcadas como Fechou, pela conversa ou na tela. *Período incompleto.")}
        </p>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section className="flex flex-col gap-2 rounded-lg border border-border p-4">
          <h2 className="font-semibold">{t("Por canal")}</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-text-muted">
              <tr>
                <th className="py-1 pr-4">{t("Canal")}</th>
                <th className="py-1 pr-4">{t("Contatos")}</th>
                <th className="py-1 pr-4">{t("Vendas")}</th>
                <th className="py-1">{t("Receita")}</th>
              </tr>
            </thead>
            <tbody>
              {CANAIS.filter((c) => rel.por_canal[c].contatos || rel.por_canal[c].vendas).map((c) => (
                <tr key={c} className="border-t border-border">
                  <td className="py-1 pr-4">{ROTULO_DO_CANAL[c]}</td>
                  <td className="py-1 pr-4">{rel.por_canal[c].contatos}</td>
                  <td className="py-1 pr-4">{rel.por_canal[c].vendas}</td>
                  <td className="py-1">{rel.por_canal[c].receita_cents ? reais(rel.por_canal[c].receita_cents) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="flex flex-col gap-2 rounded-lg border border-border p-4">
          <h2 className="font-semibold">{t("Para onde vão os contatos")}</h2>
          <table className="w-full text-sm">
            <tbody>
              {DESTINOS.map((d) => (
                <tr key={d} className="border-t border-border">
                  <td className="py-1 pr-4">{ROTULO_DO_DESTINO[d]}</td>
                  <td className="py-1 pr-4">{rel.destinos[d]}</td>
                  <td className="py-1 text-text-muted">
                    {totalDestinos && rel.destinos[d]
                      ? `${((rel.destinos[d] / totalDestinos) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`
                      : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-text-muted">
            {t("Sem retorno: a equipe respondeu e o cliente não voltou. Conversa abandonada: o cliente chamou e ficou mais de 24 horas sem resposta.")}
          </p>
        </section>
      </div>
    </div>
  );
}
