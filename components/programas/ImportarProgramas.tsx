"use client";
/** Colar da planilha ou escolher um CSV; a leitura é no navegador. */
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { TETO_DA_IMPORTACAO, lerPlanilhaDeProgramas } from "@/lib/programas/planilha";

export function ImportarProgramas({ aoFechar, aoImportar }: { aoFechar: () => void; aoImportar: () => void }) {
  const t = useT();
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const lida = useMemo(() => (texto.trim() ? lerPlanilhaDeProgramas(texto) : undefined), [texto]);
  const linhas = lida?.linhas ?? [];

  async function escolherArquivo(arquivo: File | undefined) {
    if (!arquivo) return;
    if (!/\.(csv|tsv|txt)$/i.test(arquivo.name) || arquivo.size > 5 * 1024 * 1024) {
      toast.error(t("Envie um arquivo CSV de até 5 MB. No Google Planilhas: Arquivo, Fazer download, CSV."));
      return;
    }
    setTexto(await arquivo.text());
  }

  async function importar() {
    setEnviando(true);
    try {
      const { data } = await apiClient.post<{ data: { gravados: number; ja_existiam: number } }>("/api/v1/programas/importar", { linhas });
      toast.success(t("{n} programas importados. {r} já estavam na lista e não mudaram.").replace("{n}", String(data.gravados)).replace("{r}", String(data.ja_existiam)));
      aoImportar();
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Não foi possível importar."));
      setEnviando(false);
    }
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && aoFechar()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Importar programas da planilha")}</DialogTitle>
          <DialogDescription>
            {t("Na planilha, selecione tudo com a linha de títulos, copie e cole aqui. Um programa por linha. O que já está na lista não muda.")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Label htmlFor="programas-colar">{t("Conteúdo da planilha")}</Label>
          <Textarea id="programas-colar" rows={6} value={texto} onChange={(e) => setTexto(e.target.value)} className="font-mono text-xs" />
          <input type="file" accept=".csv,.tsv,.txt" aria-label={t("Ou escolha um arquivo CSV")} onChange={(e) => void escolherArquivo(e.target.files?.[0])} className="text-sm" />
          {lida === null && <p role="alert" className="text-sm text-destructive">{t("Não achei a linha de títulos. Ela precisa ter Programa e mais uma coluna, como Versões ou Valor.")}</p>}
          {lida && (
            <div className="space-y-1 rounded-md border p-3 text-sm" data-testid="previa-dos-programas">
              <p className="font-medium">{t("{n} programas prontos para importar").replace("{n}", String(linhas.length))}</p>
              {lida.sites_recusados > 0 && <p className="text-muted-foreground">{t("{n} sites não são um endereço da web e ficam em branco.").replace("{n}", String(lida.sites_recusados))}</p>}
              {linhas.length > TETO_DA_IMPORTACAO && <p className="text-destructive">{t("São no máximo 500 programas por vez. Divida a planilha.")}</p>}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={aoFechar} disabled={enviando}>{t("Cancelar")}</Button>
          <Button onClick={() => void importar()} disabled={enviando || linhas.length === 0 || linhas.length > TETO_DA_IMPORTACAO}>{enviando ? t("Importando…") : t("Importar")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
