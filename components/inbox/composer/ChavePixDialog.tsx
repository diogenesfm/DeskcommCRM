"use client";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { chaveParaLer, ROTULO_DO_TIPO, type ChavePix } from "@/lib/messaging/chave-pix";

/** Mostra de quem é a chave antes de enviar: é o dinheiro do cliente que vai para ela. */
export function ChavePixDialog({
  onFechar,
  enviando,
  onEnviar,
}: {
  onFechar: () => void;
  enviando: boolean;
  onEnviar: (pix: ChavePix) => void;
}) {
  const t = useT();
  const q = useQuery({
    queryKey: ["chave-pix"],
    queryFn: async () =>
      (await apiClient.get<{ data: { chave_pix: ChavePix | null } }>("/api/v1/settings/chave-pix")).data.chave_pix,
    // Sempre a chave de agora: uma cópia velha mandaria o dinheiro para o lugar errado.
    staleTime: 0,
    gcTime: 0,
  });
  const pix = q.isFetching ? null : q.data;
  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Enviar chave Pix")}</DialogTitle>
          <DialogDescription>
            {t("O cliente recebe os dados de quem recebe e, em outra mensagem, só a chave, pronta para copiar.")}
          </DialogDescription>
        </DialogHeader>
        {q.isFetching ? (
          <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>
        ) : q.isError ? (
          <p role="alert" className="text-sm text-destructive">{t("Não consegui carregar a chave Pix.")}</p>
        ) : pix ? (
          <div className="rounded-lg border border-border p-3 text-sm">
            <p className="font-semibold">{pix.titular}</p>
            <p className="break-all text-muted-foreground">
              {t(ROTULO_DO_TIPO[pix.tipo])}: {chaveParaLer(pix)}
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("Nenhuma chave Pix cadastrada. Um administrador cadastra em Configurações, Atendimento.")}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onFechar}>
            {t("Cancelar")}
          </Button>
          <Button type="button" disabled={!pix || enviando} onClick={() => pix && onEnviar(pix)}>
            {enviando ? t("Enviando…") : t("Enviar")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
