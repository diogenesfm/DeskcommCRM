"use client";

import { useState, useTransition } from "react";

import { updateModuloDaEmpresa } from "@/app/actions/settings/updateModuloDaEmpresa";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import type { FuncaoDeNegocio, ModuloDeNegocio, NegocioNaEmpresa } from "@/lib/instalacao/modulos-de-negocio";
import { TEXTO_DE_NEGOCIO } from "@/lib/recursos-opcionais/textos-de-negocio";

type Alvo = ModuloDeNegocio | FuncaoDeNegocio;

/**
 * Os módulos por tipo de negócio de UMA empresa (docs/specs/modulos-por-negocio.md).
 * Começam desligados; desligar o módulo guarda a escolha de cada função.
 */
export function ModulosDeNegocio({ empresaId, inicial }: { empresaId: string; inicial: readonly NegocioNaEmpresa[] }) {
  const t = useT();
  const [modulos, setModulos] = useState(inicial);
  const [confirmar, setConfirmar] = useState<Alvo | null>(null);
  const [erro, setErro] = useState(false);
  const [pendente, startTransition] = useTransition();

  function gravar(alvo: Alvo, ligar: boolean) {
    const antes = modulos;
    setErro(false);
    setModulos(
      modulos.map((m) => ({
        ...m,
        ligado: m.modulo === alvo ? ligar : m.ligado,
        funcoes: m.funcoes.map((f) => (f.funcao === alvo ? { ...f, escolhida: ligar } : f)),
      })),
    );
    startTransition(async () => {
      const r = await updateModuloDaEmpresa({ organizationId: empresaId, modulo: alvo, estado: ligar ? "ligado" : "desligado" });
      if (!r.ok) {
        setModulos(antes);
        setErro(true);
      }
    });
  }

  function trocar(m: NegocioNaEmpresa, alvo: Alvo, ligar: boolean) {
    // Só a ponte de agenda para um trabalho em andamento entre dois sistemas.
    const paraAAgenda =
      !ligar && (alvo === "agenda_da_clinica" || (alvo === m.modulo && m.funcoes.some((f) => f.funcao === "agenda_da_clinica" && f.escolhida)));
    if (paraAAgenda) setConfirmar(alvo);
    else gravar(alvo, ligar);
  }

  return (
    <div className="space-y-3" data-testid="modulos-de-negocio">
      <div className="space-y-1">
        <h3 className="font-semibold">{t("Módulos por tipo de negócio")}</h3>
        <p className="text-sm text-muted-foreground">
          {t("Começam desligados e valem só para esta empresa. Desligar esconde as funções e recusa o acesso, sem apagar nada.")}
        </p>
      </div>
      {modulos.map((m) => (
        <div key={m.modulo} className="space-y-4 rounded-lg border p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <Label htmlFor={`negocio-${m.modulo}`} className="text-base">
                {t(TEXTO_DE_NEGOCIO[m.modulo].nome)}
              </Label>
              <p className="text-sm text-muted-foreground">{t(TEXTO_DE_NEGOCIO[m.modulo].oQueFaz)}</p>
            </div>
            <Switch id={`negocio-${m.modulo}`} checked={m.ligado} disabled={pendente} onCheckedChange={(v) => trocar(m, m.modulo, v)} />
          </div>
          <ul className="space-y-3 border-l pl-4">
            {m.funcoes.map((f) => (
              <li key={f.funcao} className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <Label htmlFor={`negocio-${f.funcao}`}>{t(TEXTO_DE_NEGOCIO[f.funcao].nome)}</Label>
                  <p className="text-sm text-muted-foreground">{t(TEXTO_DE_NEGOCIO[f.funcao].oQueFaz)}</p>
                </div>
                <Switch
                  id={`negocio-${f.funcao}`}
                  checked={f.escolhida}
                  disabled={pendente || !m.ligado}
                  onCheckedChange={(v) => trocar(m, f.funcao, v)}
                />
              </li>
            ))}
          </ul>
          {m.modulo === "gestao_clinica" && (
            <p className="text-xs text-muted-foreground">
              {t("A proteção contra afirmação clínica da IA não muda aqui: ela continua na parte Segurança de cada agente, com a escolha de cada empresa.")}
            </p>
          )}
        </div>
      ))}
      {erro && (
        <p className="text-sm text-destructive" role="alert">
          {t("Não deu para salvar. Tente de novo em instantes.")}
        </p>
      )}
      <AlertDialog open={confirmar !== null} onOpenChange={(aberto) => !aberto && setConfirmar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Desligar a agenda com o Elemental Clinic?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("As consultas deixam de passar de um sistema para o outro até você ligar de novo. O que já está nas duas agendas continua lá.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmar) gravar(confirmar, false);
                setConfirmar(null);
              }}
            >
              {t("Desligar")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
