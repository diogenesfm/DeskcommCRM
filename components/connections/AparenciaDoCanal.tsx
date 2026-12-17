"use client";

import { useRef, useState, type CSSProperties } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { aparenciaDoCanal, corDoCanalValida } from "@/lib/channels/aparencia";
import { Palette } from "@/lib/ui/icons";

import { encaixarLogo } from "./encaixar-logo";

/**
 * A APARÊNCIA DO NÚMERO na lista de conversas (docs/specs/cor-e-logo-do-canal.md):
 * a cor da faixa e do selo, e o logo no canto do avatar. Só o administrador
 * chega aqui (a tela de Conexões já exige o papel; as rotas conferem de novo).
 */
export function AparenciaDoCanal({
  channelId,
  cor,
  logoCaminho,
  onSaved,
}: {
  channelId: string;
  cor: string | null | undefined;
  logoCaminho: string | null | undefined;
  onSaved: () => void | Promise<unknown>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [corDigitada, setCorDigitada] = useState(cor ?? "");
  const [ocupado, setOcupado] = useState(false);
  const entrada = useRef<HTMLInputElement | null>(null);

  const atual = aparenciaDoCanal({ cor, logo_caminho: logoCaminho });
  const corValida = corDoCanalValida(corDigitada);
  const temLogo = Boolean(logoCaminho);
  const rota = `/api/v1/channel-sessions/${channelId}`;

  function abrirDialogo() {
    setCorDigitada(cor ?? "");
    setOpen(true);
  }

  async function salvarCor(valor: string | null) {
    setOcupado(true);
    try {
      await apiClient.patch(`${rota}/aparencia`, { cor: valor ? valor.toLowerCase() : null });
      toast.success(valor ? t("Cor do canal atualizada.") : t("Cor do canal removida."));
      await onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? t(error.message) : t("Não foi possível salvar a cor."));
    } finally {
      setOcupado(false);
    }
  }

  async function mensagemDoErro(resposta: Response): Promise<string | null> {
    const corpo = (await resposta.json().catch(() => null)) as { error?: { message?: string } } | null;
    return corpo?.error?.message ?? null;
  }

  async function enviarLogo(arquivo: File) {
    setOcupado(true);
    try {
      let logo: Blob;
      try {
        logo = await encaixarLogo(arquivo);
      } catch {
        toast.error(t("Não consegui ler esta imagem. Envie um logo em PNG ou JPG."));
        return;
      }
      const form = new FormData();
      form.append("file", logo, "logo.png");
      const resposta = await fetch(`${rota}/logo`, { method: "POST", body: form });
      if (!resposta.ok) {
        toast.error((await mensagemDoErro(resposta)) ?? t("Erro ao enviar o logo."));
        return;
      }
      toast.success(t("Logo do canal atualizado."));
      await onSaved();
    } catch {
      toast.error(t("Erro ao enviar o logo."));
    } finally {
      setOcupado(false);
    }
  }

  async function removerLogo() {
    setOcupado(true);
    try {
      const resposta = await fetch(`${rota}/logo`, { method: "DELETE" });
      if (!resposta.ok) {
        toast.error((await mensagemDoErro(resposta)) ?? t("Erro ao remover o logo."));
        return;
      }
      toast.success(t("Logo do canal removido."));
      await onSaved();
    } catch {
      toast.error(t("Erro ao remover o logo."));
    } finally {
      setOcupado(false);
    }
  }

  const amostra = corValida ? ({ "--cor-canal": corDigitada } as CSSProperties) : undefined;

  return (
    <>
      <Button variant="outline" size="sm" onClick={abrirDialogo}>
        <Palette size={14} aria-hidden />
        {t("Aparência")}
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? abrirDialogo() : setOpen(false))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Aparência do canal")}</DialogTitle>
            <DialogDescription>
              {t("A cor e o logo aparecem na lista de conversas e no cabeçalho, para identificar por qual número cada conversa entrou.")}
            </DialogDescription>
          </DialogHeader>

          <section className="flex flex-col gap-2">
            <Label htmlFor={`cor-do-canal-${channelId}`}>{t("Cor em hexadecimal")}</Label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label={t("Escolher a cor")}
                value={corValida ? corDigitada.toLowerCase() : "#000000"}
                onChange={(e) => setCorDigitada(e.target.value)}
                className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-border bg-background p-1"
              />
              <Input
                id={`cor-do-canal-${channelId}`}
                value={corDigitada}
                maxLength={7}
                placeholder="#1a7f37"
                onChange={(e) => setCorDigitada(e.target.value.trim())}
              />
              <span
                className="h-9 w-9 shrink-0 rounded-md border border-border bg-[color:var(--cor-canal)]"
                style={amostra}
                aria-hidden
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void salvarCor(corDigitada)} disabled={ocupado || !corValida}>
                {t("Salvar cor")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => void salvarCor(null)} disabled={ocupado || !atual.cor}>
                {t("Sem cor")}
              </Button>
            </div>
          </section>

          <section className="flex flex-col gap-2 border-t border-border pt-4">
            <span className="text-sm font-medium">{t("Logo")}</span>
            <div className="flex items-center gap-3">
              {atual.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- logo de bucket público, prévia pequena
                <img
                  src={atual.logoUrl}
                  alt={t("Logo atual do canal")}
                  width={48}
                  height={48}
                  className="h-12 w-12 rounded-full border border-border bg-background object-contain"
                />
              ) : (
                <span className="text-xs text-muted-foreground">{t("Sem logo: aparece o ícone da rede.")}</span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("PNG ou JPG. A imagem é reduzida para caber num quadrado, sem cortar.")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => entrada.current?.click()} disabled={ocupado}>
                {temLogo ? t("Trocar logo") : t("Enviar logo")}
              </Button>
              {temLogo && (
                <Button size="sm" variant="outline" onClick={() => void removerLogo()} disabled={ocupado}>
                  {t("Remover logo")}
                </Button>
              )}
            </div>
            <input
              ref={entrada}
              type="file"
              accept="image/png,image/jpeg"
              className="hidden"
              data-testid="entrada-do-logo-do-canal"
              onChange={(e) => {
                const arquivo = e.target.files?.[0];
                e.target.value = "";
                if (arquivo) void enviarLogo(arquivo);
              }}
            />
          </section>
        </DialogContent>
      </Dialog>
    </>
  );
}
