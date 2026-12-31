"use client";
/** A tela Programas: a lista e, para o gestor, as solicitações. */
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { DetalhesDoPrograma } from "@/components/programas/DetalhesDoPrograma";
import { FormularioDePrograma } from "@/components/programas/FormularioDePrograma";
import { ImportarProgramas } from "@/components/programas/ImportarProgramas";
import { SolicitacoesDeProgramas } from "@/components/programas/SolicitacoesDeProgramas";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { usePodeGerenciar } from "@/hooks/auth/usePermissao";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { DadosDoPrograma, Programa } from "@/lib/programas/lista";

function ListaDeProgramas({ podeGerenciar }: { podeGerenciar: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const orgId = useAuth().activeOrg?.orgId;
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<"importar" | "novo" | null>(null);
  const [corrigindo, setCorrigindo] = useState<Programa | null>(null);
  const [excluindo, setExcluindo] = useState<Programa | null>(null);
  const consulta = useQuery({
    queryKey: ["programas", orgId, busca.trim()],
    queryFn: () => apiClient.get<{ data: { programas: Programa[]; total: number; na_lista: number } }>(`/api/v1/programas?${new URLSearchParams({ busca: busca.trim() })}`),
    placeholderData: keepPreviousData,
  });
  const dados = consulta.data?.data;
  const atualizar = () => qc.invalidateQueries({ queryKey: ["programas"] });
  const falhou = (e: unknown) => {
    toast.error(e instanceof Error ? t(e.message) : t("Não foi possível salvar."));
    return false;
  };

  async function criar(programa: DadosDoPrograma) {
    try {
      const { data } = await apiClient.post<{ data: { gravados: number } }>("/api/v1/programas/importar", { linhas: [programa] });
      if (data.gravados === 0) {
        toast.error(t("Este programa já está na lista com estas versões."));
        return false;
      }
      await atualizar();
      return true;
    } catch (e) {
      return falhou(e);
    }
  }
  async function corrigir(id: string, programa: DadosDoPrograma) {
    try {
      await apiClient.put(`/api/v1/programas/${id}`, programa);
      await atualizar();
      return true;
    } catch (e) {
      return falhou(e);
    }
  }
  async function excluir(id: string) {
    try {
      await apiClient.delete(`/api/v1/programas/${id}`);
      await atualizar();
    } catch (e) {
      falhou(e);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="max-w-xs" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={t("Buscar programa")} aria-label={t("Buscar programa")} />
        {podeGerenciar && (
          <div className="ml-auto flex gap-2">
            <Button variant="outline" onClick={() => setAberto("novo")}>{t("Novo programa")}</Button>
            <Button onClick={() => setAberto("importar")}>{t("Importar planilha")}</Button>
          </div>
        )}
      </div>
      {consulta.isError && <p role="alert" className="text-sm text-destructive">{t("Não foi possível carregar a lista de programas.")}</p>}
      {dados?.na_lista === 0 && <p className="text-sm text-muted-foreground">{t("Nenhum programa na lista ainda.")}</p>}
      {dados && dados.na_lista > 0 && dados.total === 0 && <p className="text-sm text-muted-foreground">{t("Nenhum programa com este nome.")}</p>}
      {dados && dados.total > dados.programas.length && <p className="text-sm text-muted-foreground">{t("Mostrando {n} de {total}. Use a busca.").replace("{n}", String(dados.programas.length)).replace("{total}", String(dados.total))}</p>}
      <ul className="flex flex-col gap-2">
        {dados?.programas.map((p) => (
          <li key={p.id} className="flex flex-wrap items-start gap-3 rounded-lg border p-3">
            <DetalhesDoPrograma programa={p} />
            {podeGerenciar && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setCorrigindo(p)}>{t("Corrigir")}</Button>
                <Button size="sm" variant="ghost" onClick={() => setExcluindo(p)}>{t("Excluir")}</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {aberto === "importar" && (
        <ImportarProgramas
          aoFechar={() => setAberto(null)}
          aoImportar={() => {
            setAberto(null);
            void atualizar();
          }}
        />
      )}
      {aberto === "novo" && <FormularioDePrograma titulo={t("Novo programa")} aoFechar={() => setAberto(null)} aoSalvar={criar} />}
      {corrigindo && <FormularioDePrograma titulo={t("Corrigir programa")} inicial={corrigindo} aoFechar={() => setCorrigindo(null)} aoSalvar={(v) => corrigir(corrigindo.id, v)} />}
      <AlertDialog open={excluindo !== null} onOpenChange={(a) => !a && setExcluindo(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Excluir este programa da lista?")}</AlertDialogTitle>
            <AlertDialogDescription>{excluindo?.nome}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => excluindo && void excluir(excluindo.id)}>{t("Excluir")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function PainelDeProgramas() {
  const t = useT();
  const podeGerenciar = usePodeGerenciar("/app/programas");
  if (!podeGerenciar) return <ListaDeProgramas podeGerenciar={false} />;
  return (
    <Tabs defaultValue="lista">
      <TabsList>
        <TabsTrigger value="lista">{t("Lista")}</TabsTrigger>
        <TabsTrigger value="solicitacoes">{t("Solicitações")}</TabsTrigger>
      </TabsList>
      <TabsContent value="lista"><ListaDeProgramas podeGerenciar /></TabsContent>
      <TabsContent value="solicitacoes"><SolicitacoesDeProgramas /></TabsContent>
    </Tabs>
  );
}
