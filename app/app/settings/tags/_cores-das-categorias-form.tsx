"use client";
/**
 * As cores das categorias de contato (docs/specs/categorias-de-contato.md):
 * spam, equipe e parceiros, fornecedor. A cor aparece na etiqueta ao lado do
 * nome, na lista de conversas e no cabeçalho. Grava pela rota
 * `/api/v1/settings/cores-das-categorias`, que só aceita o administrador.
 */
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiClient } from "@/lib/api/client";
import { CATEGORIAS_MARCADAS, ROTULO_DA_CATEGORIA, type CategoriaMarcada } from "@/lib/contacts/categorias";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export function CoresDasCategoriasForm({
  cores,
  podeEditar,
  idioma,
}: {
  cores: Record<CategoriaMarcada, string>;
  /** Só o administrador grava; o gerente vê as cores, sem o botão. */
  podeEditar: boolean;
  idioma: Idioma;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const [valores, setValores] = useState(cores);
  const [isPending, startTransition] = useTransition();

  function salvar(evento: React.FormEvent) {
    evento.preventDefault();
    startTransition(async () => {
      try {
        await apiClient.patch("/api/v1/settings/cores-das-categorias", valores);
        toast.success(t("Cores salvas."));
      } catch {
        toast.error(t("Não consegui salvar agora."));
      }
    });
  }

  return (
    <Card className="p-6">
      <form onSubmit={salvar} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">{t("Cores das categorias de contato")}</h3>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "Spam, equipe e parceiros e fornecedores aparecem com uma etiqueta desta cor na lista de conversas. Contatos dessas categorias não recebem resposta da IA nem mensagens automáticas.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-6">
          {CATEGORIAS_MARCADAS.map((categoria) => (
            <label key={categoria} className="flex items-center gap-2 text-sm">
              <input
                type="color"
                value={valores[categoria]}
                disabled={!podeEditar}
                onChange={(e) => setValores((v) => ({ ...v, [categoria]: e.target.value.toUpperCase() }))}
                className="h-8 w-10 cursor-pointer rounded-md border border-border bg-transparent disabled:cursor-not-allowed"
                data-testid={`cor-da-categoria-${categoria}`}
              />
              {t(ROTULO_DA_CATEGORIA[categoria])}
            </label>
          ))}
        </div>

        {podeEditar ? (
          <div>
            <Button type="submit" disabled={isPending}>
              {isPending ? t("Salvando…") : t("Salvar")}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t("Só o administrador da empresa muda estas cores.")}</p>
        )}
      </form>
    </Card>
  );
}
