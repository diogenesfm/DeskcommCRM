"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { FONTE_DO_CRM, type Linha } from "@/lib/conversas-diarias/regras";

import { diaCurto } from "./formato";

interface Item {
  conversation_id: string;
  nome: string | null;
  caixa: string | null;
  de: string | null;
}

/** Quem está por trás do número do dia. Só carrega quando a pessoa pede. */
export function ListaDoDia({ dia: inicial, linhas }: { dia: string; linhas: Linha[] }) {
  const t = useT();
  const [dia, setDia] = useState(inicial);
  const [tipo, setTipo] = useState<"novos" | "trocas" | "aguardando" | null>(null);
  const q = useQuery({
    queryKey: ["conversas-diarias", "lista", dia, tipo],
    enabled: tipo !== null,
    queryFn: () => apiClient.get<{ data: Item[] }>(`/api/v1/conversas-diarias/lista?dia=${dia}&tipo=${tipo}`),
  });
  const tipos = [
    ["novos", t("Leads novos")],
    ["trocas", t("Trocaram de número")],
    ["aguardando", t("Aguardando atendimento")],
  ] as const;
  const itens = q.data?.data ?? [];

  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="lista-do-dia">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{t("Ver as conversas de")}</span>
        <Select value={dia} onValueChange={setDia}>
          <SelectTrigger className="w-28" aria-label={t("Dia")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {linhas
              .filter((l) => l.fonte === FONTE_DO_CRM)
              .slice(-60)
              .reverse()
              .map((l) => (
                <SelectItem key={l.dia} value={l.dia}>
                  {diaCurto(l.dia)}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        {tipos.map(([valor, rotulo]) => (
          <Button
            key={valor}
            size="sm"
            variant={tipo === valor ? "default" : "outline"}
            aria-pressed={tipo === valor}
            onClick={() => setTipo(tipo === valor ? null : valor)}
          >
            {rotulo}
          </Button>
        ))}
      </div>
      {tipo && q.isLoading && <p className="text-sm text-text-muted">{t("Carregando…")}</p>}
      {tipo && q.isError && <p className="text-sm text-error-fg">{t("Não deu para carregar a lista.")}</p>}
      {tipo && q.isSuccess && itens.length === 0 && <p className="text-sm text-text-muted">{t("Nenhuma conversa.")}</p>}
      {tipo && itens.length > 0 && (
        <ul className="divide-y divide-border text-sm">
          {itens.map((i) => (
            <li key={i.conversation_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Link href={`/app/inbox?id=${i.conversation_id}`} className="font-medium text-primary hover:underline">
                {i.nome ?? t("Sem nome")}
              </Link>
              <span className="text-text-muted">{i.de ? `${i.de} → ${i.caixa ?? ""}` : i.caixa}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
