"use client";
/** As abas da tela de follow-up, com o filtro de canal e o período compartilhados. */
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/hooks/i18n/useT";
import type { FiltroDeCanal } from "@/lib/followup-de-anuncios/vocabulario";
import type { ConfigDaApi, Periodo } from "./api";
import { AuditoriaDoAtendimento } from "./AuditoriaDoAtendimento";
import { ConfigDoFollowup } from "./ConfigDoFollowup";
import { ListaDoFollowup } from "./ListaDoFollowup";
import { PlaybookDeVendas } from "./PlaybookDeVendas";
import { QuadroDeSituacoes } from "./QuadroDeSituacoes";
import { RelatorioDoFollowup } from "./RelatorioDoFollowup";
import { CLASSE_DO_SELECT } from "./SeletorDeSituacao";

const FILTROS: { valor: FiltroDeCanal; rotulo: string }[] = [
  { valor: "anuncios", rotulo: "Anúncios e site" },
  { valor: "google", rotulo: "Google Ads" },
  { valor: "meta", rotulo: "Meta" },
  { valor: "site", rotulo: "Site" },
  { valor: "sem_origem", rotulo: "Sem origem" },
  { valor: "todos", rotulo: "Todos os contatos" },
];

function isoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Relatório, auditoria, playbook e configuração são do gestor e do admin; o atendente fica com a lista dele. */
export function PainelDoFollowup({ configInicial, gestor }: { configInicial: ConfigDaApi; gestor: boolean }) {
  const t = useT();
  const [aba, setAba] = useState("followup");
  const [canal, setCanal] = useState<FiltroDeCanal>(gestor ? "anuncios" : "todos");
  const [config, setConfig] = useState(configInicial);
  const [de, setDe] = useState(() => isoLocal(new Date(Date.now() - 29 * 86_400_000)));
  const [ate, setAte] = useState(() => isoLocal(new Date()));
  const periodo: Periodo = useMemo(() => ({ de, ate }), [de, ate]);

  const atalho = (dias: number) => {
    setDe(isoLocal(new Date(Date.now() - (dias - 1) * 86_400_000)));
    setAte(isoLocal(new Date()));
  };

  const comPeriodo = aba === "situacoes" || aba === "relatorio";

  return (
    <Tabs value={aba} onValueChange={setAba} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <TabsList>
          <TabsTrigger value="followup">{t("Follow-up")}</TabsTrigger>
          {gestor ? (
            <>
              <TabsTrigger value="situacoes">{t("Situações")}</TabsTrigger>
              <TabsTrigger value="relatorio">{t("Relatório")}</TabsTrigger>
              <TabsTrigger value="auditoria">{t("Auditoria")}</TabsTrigger>
              <TabsTrigger value="playbook">{t("Playbook")}</TabsTrigger>
              <TabsTrigger value="config">{t("Configurar")}</TabsTrigger>
            </>
          ) : null}
        </TabsList>
        {aba !== "auditoria" && aba !== "playbook" && aba !== "config" ? (
          <select aria-label={t("Canal")} className={CLASSE_DO_SELECT} value={canal} onChange={(e) => setCanal(e.target.value as FiltroDeCanal)}>
            {FILTROS.map((f) => (
              <option key={f.valor} value={f.valor}>
                {f.rotulo}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {comPeriodo ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("De")}
            <Input type="date" className="h-8 w-40" value={de} max={ate} onChange={(e) => e.target.value && setDe(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("Até")}
            <Input type="date" className="h-8 w-40" value={ate} min={de} onChange={(e) => e.target.value && setAte(e.target.value)} />
          </label>
          <button type="button" className="h-8 rounded-md border border-border px-3 text-xs" onClick={() => atalho(7)}>
            {t("Últimos 7 dias")}
          </button>
          <button type="button" className="h-8 rounded-md border border-border px-3 text-xs" onClick={() => atalho(30)}>
            {t("Últimos 30 dias")}
          </button>
          <button type="button" className="h-8 rounded-md border border-border px-3 text-xs" onClick={() => atalho(90)}>
            {t("Últimos 90 dias")}
          </button>
        </div>
      ) : null}

      <TabsContent value="followup">{aba === "followup" ? <ListaDoFollowup canal={canal} gestor={gestor} /> : null}</TabsContent>
      <TabsContent value="situacoes">{aba === "situacoes" ? <QuadroDeSituacoes canal={canal} periodo={periodo} /> : null}</TabsContent>
      <TabsContent value="relatorio">{aba === "relatorio" ? <RelatorioDoFollowup canal={canal} periodo={periodo} /> : null}</TabsContent>
      <TabsContent value="auditoria">{aba === "auditoria" ? <AuditoriaDoAtendimento config={config} aoSalvarConfig={setConfig} /> : null}</TabsContent>
      <TabsContent value="playbook">{aba === "playbook" ? <PlaybookDeVendas /> : null}</TabsContent>
      {gestor ? (
        <TabsContent value="config">
          <ConfigDoFollowup inicial={config} aoSalvar={(c) => setConfig(c)} />
        </TabsContent>
      ) : null}
    </Tabs>
  );
}
