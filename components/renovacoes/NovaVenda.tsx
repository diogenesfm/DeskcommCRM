"use client";
/** Uma venda digitada: a mesma rota e as mesmas regras da importação. */
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { hojeEmSaoPaulo } from "@/lib/renovacoes/lista";
import { lerPrazoEmMeses, lerValor, somarMeses } from "@/lib/renovacoes/planilha";

export function NovaVenda({ aoFechar, aoSalvar }: { aoFechar: () => void; aoSalvar: () => void }) {
  const t = useT();
  const [v, setV] = useState({ nome: "", telefone: "", produto: "", comprado_em: hojeEmSaoPaulo(), vence_em: "", quantidade: "1", valor: "", vendedor: "", equipamento: "" });
  const [salvando, setSalvando] = useState(false);
  const calculado = v.comprado_em ? somarMeses(v.comprado_em, lerPrazoEmMeses(v.produto) ?? 12) : "";
  const mudar = (campo: keyof typeof v) => (e: { target: { value: string } }) => setV((a) => ({ ...a, [campo]: e.target.value }));

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    try {
      const { data } = await apiClient.post<{ data: { gravadas: number } }>("/api/v1/renovacoes/importar", {
        linhas: [
          {
            nome: v.nome,
            telefone: v.telefone || null,
            produto: v.produto,
            comprado_em: v.comprado_em,
            vence_em: v.vence_em || calculado,
            quantidade: Number(v.quantidade) || 1,
            valor_centavos: lerValor(v.valor),
            vendedor: v.vendedor || null,
            equipamento: v.equipamento || null,
          },
        ],
      });
      if (data.gravadas === 0) {
        toast.error(t("Esta venda já está na lista."));
        return;
      }
      toast.success(t("Venda registrada."));
      aoSalvar();
    } catch (err) {
      toast.error(err instanceof Error ? t(err.message) : t("Não foi possível salvar."));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && aoFechar()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Nova venda")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void salvar(e)} className="grid gap-3 sm:grid-cols-2">
          <Label className="flex flex-col gap-1 sm:col-span-2">{t("Cliente")}<Input required maxLength={160} value={v.nome} onChange={mudar("nome")} /></Label>
          <Label className="flex flex-col gap-1 sm:col-span-2">{t("Produto")}<Input required maxLength={200} value={v.produto} onChange={mudar("produto")} /></Label>
          <Label className="flex flex-col gap-1">{t("Telefone")}<Input inputMode="tel" maxLength={40} value={v.telefone} onChange={mudar("telefone")} /></Label>
          <Label className="flex flex-col gap-1">{t("Valor")}<Input inputMode="decimal" value={v.valor} onChange={mudar("valor")} /></Label>
          <Label className="flex flex-col gap-1">{t("Comprado em")}<Input type="date" required value={v.comprado_em} onChange={mudar("comprado_em")} /></Label>
          <Label className="flex flex-col gap-1">{t("Vence em")}<Input type="date" required value={v.vence_em || calculado} onChange={mudar("vence_em")} /></Label>
          <Label className="flex flex-col gap-1">{t("Quantidade")}<Input type="number" min={1} max={9999} value={v.quantidade} onChange={mudar("quantidade")} /></Label>
          <Label className="flex flex-col gap-1">{t("Vendedor")}<Input maxLength={120} value={v.vendedor} onChange={mudar("vendedor")} /></Label>
          <Label className="flex flex-col gap-1 sm:col-span-2">{t("Equipamento")}<Input maxLength={200} value={v.equipamento} onChange={mudar("equipamento")} /></Label>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>{t("Cancelar")}</Button>
            <Button type="submit" disabled={salvando}>{t("Salvar")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
