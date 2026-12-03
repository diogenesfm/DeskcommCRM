"use client";
/**
 * Muda a situação de um contato. Em "Fechou" pede o valor da venda; em "Não
 * fechou", o motivo da perda (o mesmo vocabulário do funil).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { CANONICAL_LOST_REASONS, ROTULO_DO_MOTIVO_CANONICO } from "@/lib/schemas/leads";
import { ROTULO_DA_SITUACAO, SITUACOES, type Situacao } from "@/lib/followup-de-anuncios/vocabulario";
import { api } from "./api";

const MOTIVOS = CANONICAL_LOST_REASONS.filter((m) => m !== "moved_to_another_pipeline");

export const CLASSE_DO_SELECT =
  "h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-hidden focus:ring-2 focus:ring-ring";

export function SeletorDeSituacao({
  contactId,
  situacao,
  aoMudar,
}: {
  contactId: string;
  situacao: Situacao;
  aoMudar: () => void;
}) {
  const t = useT();
  const [escolhida, setEscolhida] = useState<Situacao>(situacao);
  const [valor, setValor] = useState("");
  const [motivo, setMotivo] = useState<string>("other");
  const [salvando, setSalvando] = useState(false);

  const salvar = async (nova: Situacao) => {
    setSalvando(true);
    try {
      const cents = valor.trim() ? Math.round(Number(valor.replace(/\./g, "").replace(",", ".")) * 100) : null;
      if (nova === "fechou" && valor.trim() && (!Number.isFinite(cents) || (cents ?? 0) < 0)) {
        toast.error(t("Valor inválido. Use, por exemplo, 1800 ou 1.800,00."));
        return;
      }
      const r = await api.marcar(contactId, {
        situacao: nova,
        valor_cents: nova === "fechou" ? cents : null,
        motivo_da_perda: nova === "nao_fechou" ? motivo : null,
      });
      toast.success(
        r.funil === "sem_negocio_aberto"
          ? t("Situação salva. O contato não tem negócio aberto no funil.")
          : t("Situação salva."),
      );
      setValor("");
      aoMudar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setSalvando(false);
    }
  };

  const precisaDeDetalhe = escolhida !== situacao && (escolhida === "fechou" || escolhida === "nao_fechou");

  return (
    <div className="flex flex-col gap-2">
      <select
        aria-label={t("Situação")}
        className={CLASSE_DO_SELECT}
        value={escolhida}
        disabled={salvando}
        onChange={(e) => {
          const nova = e.target.value as Situacao;
          setEscolhida(nova);
          if (nova !== situacao && nova !== "fechou" && nova !== "nao_fechou") void salvar(nova);
        }}
      >
        {SITUACOES.map((s) => (
          <option key={s} value={s}>
            {ROTULO_DA_SITUACAO[s]}
          </option>
        ))}
      </select>
      {precisaDeDetalhe ? (
        <div className="flex flex-wrap items-center gap-2">
          {escolhida === "fechou" ? (
            <Input
              aria-label={t("Valor do fechamento (R$)")}
              placeholder={t("Valor (R$)")}
              inputMode="decimal"
              className="h-8 w-28 text-xs"
              value={valor}
              onChange={(e) => setValor(e.target.value)}
            />
          ) : (
            <select aria-label={t("Motivo")} className={CLASSE_DO_SELECT} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
              {MOTIVOS.map((m) => (
                <option key={m} value={m}>
                  {ROTULO_DO_MOTIVO_CANONICO[m]}
                </option>
              ))}
            </select>
          )}
          <Button size="sm" className="h-8" disabled={salvando} onClick={() => void salvar(escolhida)}>
            {t("Salvar")}
          </Button>
          <Button size="sm" variant="ghost" className="h-8" disabled={salvando} onClick={() => setEscolhida(situacao)}>
            {t("Cancelar")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
