"use client";
/**
 * Aba Situações: os contatos que chegaram no período, em colunas por situação.
 * A situação muda pelo seletor do cartão (Fechou pede o valor; Não fechou, o motivo).
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import type { CartaoDoQuadro } from "@/lib/followup-de-anuncios/carregar";
import { ROTULO_DA_SITUACAO, SITUACOES, type FiltroDeCanal, type Situacao } from "@/lib/followup-de-anuncios/vocabulario";
import { api, dataHora, reais, type Periodo } from "./api";
import { EtiquetaDoCanal } from "./ListaDoFollowup";
import { SeletorDeSituacao } from "./SeletorDeSituacao";

type Quadro = { colunas: Record<Situacao, CartaoDoQuadro[]>; orcamento_em_aberto_cents: number };

export function QuadroDeSituacoes({ canal, periodo }: { canal: FiltroDeCanal; periodo: Periodo }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const [quadro, setQuadro] = useState<Quadro | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      setErro(null);
      setQuadro(await api.quadro(canal, periodo));
    } catch (e) {
      setErro(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  }, [canal, periodo, t]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (erro) return <p className="text-sm text-destructive">{erro}</p>;
  if (!quadro) return <p className="text-sm text-text-muted">{t("Carregando…")}</p>;

  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {SITUACOES.map((s) => {
        const cartoes = quadro.colunas[s];
        return (
          <section key={s} className="flex w-64 shrink-0 flex-col gap-2 rounded-lg bg-muted p-2">
            <header className="px-1">
              <div className="flex items-center justify-between text-sm font-semibold">
                <span>{ROTULO_DA_SITUACAO[s]}</span>
                <span className="text-text-muted">{cartoes.length}</span>
              </div>
              {s === "orcamento_enviado" && quadro.orcamento_em_aberto_cents > 0 ? (
                <p className="text-xs text-text-muted">
                  {t("Em aberto")} {reais(quadro.orcamento_em_aberto_cents)}
                </p>
              ) : null}
            </header>
            {cartoes.length === 0 ? <p className="px-1 text-xs text-text-muted">{t("Nenhum contato.")}</p> : null}
            {cartoes.map((c) => (
              <article key={c.contact_id} className="flex flex-col gap-1 rounded-md border border-border bg-background p-2 text-sm">
                <Link href={`/app/inbox/${c.conversation_id}`} className="truncate font-medium hover:underline">
                  {c.nome}
                </Link>
                <span className="text-xs text-text-muted">
                  {c.final_do_telefone ? `${t("final")} ${c.final_do_telefone} · ` : ""}
                  {t("chegou")} {dataHora(c.chegou_em, idioma)}
                </span>
                <div>
                  <EtiquetaDoCanal canal={c.canal} />
                </div>
                {c.orcamento_texto ? (
                  <span className="text-xs">
                    {t("Orçamento")} {c.orcamento_texto}
                  </span>
                ) : null}
                {c.venda_cents ? (
                  <span className="text-xs font-medium">
                    {t("Venda")} {reais(c.venda_cents)}
                  </span>
                ) : null}
                {c.consulta_em ? (
                  <span className="rounded-md bg-success-bg px-1.5 py-0.5 text-xs text-success-fg">
                    {t("Consulta")}: {dataHora(c.consulta_em, idioma)}
                  </span>
                ) : null}
                {c.agendou_em ? (
                  <span className="text-xs text-text-muted">
                    {t("Agendou em")} {dataHora(c.agendou_em, idioma)}
                  </span>
                ) : null}
                {c.marcado_por === "leitura" || c.marcado_por === "agenda" ? (
                  <span className="text-[11px] text-text-muted">
                    {c.marcado_por === "agenda" ? t("Lido da agenda do CRM") : t("Lido da conversa")}
                  </span>
                ) : null}
                <SeletorDeSituacao contactId={c.contact_id} situacao={c.situacao} aoMudar={() => void carregar()} />
              </article>
            ))}
          </section>
        );
      })}
    </div>
  );
}
