"use client";
/** Colar da planilha ou escolher um CSV. A leitura é toda no navegador: a chave de licença não sai daqui. */
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { lerPlanilha, type MotivoDeFora } from "@/lib/renovacoes/planilha";

const MOTIVO: Record<MotivoDeFora, string> = {
  sem_nome: "sem o nome do cliente",
  sem_produto: "sem o produto",
  sem_data: "sem data de compra válida",
  vencimento_invalido: "vencimento antes da compra",
};
const TETO = 2000;

export function ImportarVendas({ aoFechar, aoImportar }: { aoFechar: () => void; aoImportar: () => void }) {
  const t = useT();
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const lida = useMemo(() => (texto.trim() ? lerPlanilha(texto) : undefined), [texto]);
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
      const { data } = await apiClient.post<{ data: { gravadas: number; ja_existiam: number; ligadas: number } }>("/api/v1/renovacoes/importar", { linhas });
      toast.success(
        t("{n} vendas importadas, {l} ligadas a contatos do CRM. {r} já existiam.")
          .replace("{n}", String(data.gravadas))
          .replace("{l}", String(data.ligadas))
          .replace("{r}", String(data.ja_existiam)),
      );
      aoImportar();
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Não foi possível importar."));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && aoFechar()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Importar vendas da planilha")}</DialogTitle>
          <DialogDescription>
            {t("Na planilha, selecione tudo com a linha de títulos, copie e cole aqui. Faça uma guia por vez. A coluna Chave é ignorada e não sai do seu computador.")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Label htmlFor="renovacoes-colar">{t("Conteúdo da planilha")}</Label>
          <Textarea id="renovacoes-colar" rows={6} value={texto} onChange={(e) => setTexto(e.target.value)} className="font-mono text-xs" />
          <input
            type="file"
            accept=".csv,.tsv,.txt"
            aria-label={t("Ou escolha um arquivo CSV")}
            onChange={(e) => void escolherArquivo(e.target.files?.[0])}
            className="text-sm"
          />
          {lida === null && (
            <p role="alert" className="text-sm text-destructive">
              {t("Não achei a linha de títulos. Ela precisa ter Nome, Produto e Data da compra.")}
            </p>
          )}
          {lida && (
            <div className="space-y-1 rounded-md border p-3 text-sm" data-testid="previa-da-importacao">
              <p className="font-medium">{t("{n} vendas prontas para importar").replace("{n}", String(linhas.length))}</p>
              <p className="text-muted-foreground">
                {t("{s} sem telefone, {e} sem prazo no nome do produto (vale 1 ano, para conferir).")
                  .replace("{s}", String(linhas.filter((l) => !l.telefone).length))
                  .replace("{e}", String(linhas.filter((l) => l.prazo_estimado).length))}
              </p>
              {lida.fora.length > 0 && (
                <details>
                  <summary>{t("{n} linhas ficam de fora").replace("{n}", String(lida.fora.length))}</summary>
                  <ul className="max-h-32 overflow-y-auto pl-4">
                    {lida.fora.map((f) => (
                      <li key={f.linha}>
                        {t("Linha {n}").replace("{n}", String(f.linha))}: {t(MOTIVO[f.motivo])}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {linhas.length > TETO && <p className="text-destructive">{t("São no máximo 2.000 vendas por vez. Divida a planilha.")}</p>}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={aoFechar} disabled={enviando}>{t("Cancelar")}</Button>
          <Button onClick={() => void importar()} disabled={enviando || linhas.length === 0 || linhas.length > TETO}>
            {enviando ? t("Importando…") : t("Importar")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
