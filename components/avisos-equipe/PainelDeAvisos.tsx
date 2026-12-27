"use client";
/** As abas da tela: Novo aviso, Avisos, Pendências, Relatórios e Equipe. */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { MembroDaEquipe } from "@/lib/avisos-equipe/equipe";
import type { ResumoDoLote } from "@/lib/avisos-equipe/lista";
import { api } from "./api";
import { AvisosAgendados } from "./AvisosAgendados";
import { CadastroDaEquipe } from "./CadastroDaEquipe";
import { NovoAviso } from "./NovoAviso";
import { PendenciasDaEquipe } from "./PendenciasDaEquipe";
import { RelatoriosDaEquipe } from "./RelatoriosDaEquipe";

export function PainelDeAvisos({ equipeInicial }: { equipeInicial: MembroDaEquipe[] }) {
  const t = useT();
  const [aba, setAba] = useState(equipeInicial.length ? "novo" : "equipe");
  const [equipe, setEquipe] = useState(equipeInicial);
  const [lotes, setLotes] = useState<ResumoDoLote[] | null>(null);

  const recarregarLotes = useCallback(async () => {
    try {
      setLotes(await api.lotes());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  }, [t]);

  useEffect(() => {
    if (aba === "avisos") void recarregarLotes();
  }, [aba, recarregarLotes]);

  return (
    <Tabs value={aba} onValueChange={setAba} className="flex flex-col gap-4">
      <TabsList className="self-start">
        <TabsTrigger value="novo">{t("Novo aviso")}</TabsTrigger>
        <TabsTrigger value="avisos">{t("Avisos")}</TabsTrigger>
        <TabsTrigger value="pendencias">{t("Pendências")}</TabsTrigger>
        <TabsTrigger value="relatorios">{t("Relatórios")}</TabsTrigger>
        <TabsTrigger value="equipe">{t("Equipe")}</TabsTrigger>
      </TabsList>
      <TabsContent value="novo">
        <NovoAviso equipe={equipe} aoAgendar={() => setAba("avisos")} />
      </TabsContent>
      <TabsContent value="avisos">
        {lotes === null ? (
          <p className="text-sm text-text-muted">{t("Carregando…")}</p>
        ) : (
          <AvisosAgendados lotes={lotes} aoMudar={() => void recarregarLotes()} />
        )}
      </TabsContent>
      <TabsContent value="pendencias">
        <PendenciasDaEquipe aoIrParaEquipe={() => setAba("equipe")} />
      </TabsContent>
      <TabsContent value="relatorios">
        {aba === "relatorios" ? <RelatoriosDaEquipe /> : null}
      </TabsContent>
      <TabsContent value="equipe">
        <CadastroDaEquipe equipe={equipe} aoMudar={setEquipe} />
      </TabsContent>
    </Tabs>
  );
}
