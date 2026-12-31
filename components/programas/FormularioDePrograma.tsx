"use client";
/** Os campos de um programa: serve para o novo, para corrigir e para o que a equipe conseguiu. */
import { useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { ROTULO_DO_SISTEMA, SISTEMAS, type DadosDoPrograma, type Sistema } from "@/lib/programas/lista";
import { lerSite } from "@/lib/programas/planilha";

export const CAMPO = "h-9 w-full rounded-md border border-border bg-background px-2 text-sm";

export function FormularioDePrograma({
  titulo, descricao, inicial, extra, aoFechar, aoSalvar,
}: {
  titulo: string;
  descricao?: string;
  inicial?: Partial<DadosDoPrograma>;
  extra?: ReactNode;
  aoFechar: () => void;
  /** `true` = salvou: o diálogo fecha. */
  aoSalvar: (dados: DadosDoPrograma) => Promise<boolean>;
}) {
  const t = useT();
  const [v, setV] = useState({
    nome: inicial?.nome ?? "", versoes: inicial?.versoes ?? "", licenca: inicial?.licenca ?? "", site: inicial?.site ?? "",
    requisitos: inicial?.requisitos ?? "", valor: inicial?.valor ?? "", observacoes: inicial?.observacoes ?? "",
  });
  const [sistema, setSistema] = useState<Sistema | "">(inicial?.sistema ?? "");
  const [remoto, setRemoto] = useState(inicial?.remoto === true ? "sim" : inicial?.remoto === false ? "nao" : "");
  const [salvando, setSalvando] = useState(false);
  const mudar = (campo: keyof typeof v) => (e: { target: { value: string } }) => setV((a) => ({ ...a, [campo]: e.target.value }));
  const siteRuim = v.site.trim() !== "" && lerSite(v.site) === null;

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (siteRuim) return;
    setSalvando(true);
    const vazio = (s: string) => s.trim() || null;
    const ok = await aoSalvar({
      nome: v.nome.trim(), versoes: vazio(v.versoes), sistema: sistema || null, site: lerSite(v.site), licenca: vazio(v.licenca),
      requisitos: vazio(v.requisitos), remoto: remoto ? remoto === "sim" : null, valor: vazio(v.valor), observacoes: vazio(v.observacoes),
    });
    if (ok) aoFechar();
    else setSalvando(false);
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && aoFechar()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          {descricao && <DialogDescription>{descricao}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={(e) => void salvar(e)} className="grid gap-3 sm:grid-cols-2">
          <Label className="flex flex-col gap-1 sm:col-span-2">{t("Programa")}<Input required maxLength={120} value={v.nome} onChange={mudar("nome")} /></Label>
          <Label className="flex flex-col gap-1">{t("Versões")}<Input maxLength={200} value={v.versoes} onChange={mudar("versoes")} /></Label>
          <Label className="flex flex-col gap-1">{t("Valor da instalação")}<Input maxLength={200} value={v.valor} onChange={mudar("valor")} /></Label>
          <Label className="flex flex-col gap-1">
            {t("Sistema")}
            <select className={CAMPO} value={sistema} onChange={(e) => setSistema(e.target.value as Sistema | "")}>
              <option value="">{t("Não informado")}</option>
              {SISTEMAS.map((s) => <option key={s} value={s}>{t(ROTULO_DO_SISTEMA[s])}</option>)}
            </select>
          </Label>
          <Label className="flex flex-col gap-1">
            {t("Instala remoto")}
            <select className={CAMPO} value={remoto} onChange={(e) => setRemoto(e.target.value)}>
              <option value="">{t("Não informado")}</option>
              <option value="sim">{t("Sim")}</option>
              <option value="nao">{t("Não")}</option>
            </select>
          </Label>
          <Label className="flex flex-col gap-1 sm:col-span-2">{t("Tipo de licença")}<Input maxLength={200} value={v.licenca} onChange={mudar("licenca")} /></Label>
          <Label className="flex flex-col gap-1 sm:col-span-2">
            {t("Site oficial do instalador")}
            <Input inputMode="url" maxLength={500} value={v.site} onChange={mudar("site")} aria-invalid={siteRuim} />
            {siteRuim && <span role="alert" className="text-xs text-destructive">{t("Use o endereço da página, como https://www.example.com.")}</span>}
          </Label>
          <Label className="flex flex-col gap-1 sm:col-span-2">{t("Requisitos do computador")}<Input maxLength={500} value={v.requisitos} onChange={mudar("requisitos")} /></Label>
          <Label className="flex flex-col gap-1 sm:col-span-2">{t("Observações")}<Textarea maxLength={1000} value={v.observacoes} onChange={mudar("observacoes")} /></Label>
          <DialogFooter className="sm:col-span-2">
            {extra}
            <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>{t("Cancelar")}</Button>
            <Button type="submit" disabled={salvando || siteRuim}>{t("Salvar")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
