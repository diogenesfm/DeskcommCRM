"use client";
/** A chave Pix que os atendentes enviam pelo "+" da conversa. Só administrador muda. */
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { normalizarChave, ROTULO_DO_TIPO, TIPOS_DE_CHAVE, type ChavePix, type TipoDeChave } from "@/lib/messaging/chave-pix";

const VAZIA: ChavePix = { tipo: "cnpj", chave: "", titular: "" };

export function ChavePixForm({ inicial, podeMudar }: { inicial: ChavePix | null; podeMudar: boolean }) {
  const t = useT();
  const [form, setForm] = useState<ChavePix>(inicial ?? VAZIA);
  const [temChave, setTemChave] = useState(inicial !== null);
  const [isPending, startTransition] = useTransition();
  const invalida = form.chave.trim() !== "" && normalizarChave(form.tipo, form.chave) === null;
  const travado = isPending || !podeMudar;

  function gravar(chave_pix: ChavePix | null) {
    startTransition(async () => {
      try {
        const r = await apiClient.patch<{ data: { chave_pix: ChavePix | null } }>("/api/v1/settings/chave-pix", { chave_pix });
        setForm(r.data.chave_pix ?? VAZIA);
        setTemChave(r.data.chave_pix !== null);
        toast.success(r.data.chave_pix ? t("Chave Pix salva.") : t("Chave Pix removida."));
      } catch (err) {
        toast.error(err instanceof Error ? t(err.message) : t("Não consegui salvar."));
      }
    });
  }

  return (
    <form
      className="flex max-w-3xl flex-col gap-4"
      data-testid="form-chave-pix"
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalida) gravar(form);
      }}
    >
      <Card className="space-y-4 p-4">
        <div>
          <h2 className="text-sm font-semibold">{t("Chave Pix")}</h2>
          <p className="text-xs text-muted-foreground">
            {t("O atendente envia pelo botão + da conversa: uma mensagem com o nome de quem recebe e outra só com a chave, pronta para copiar.")}
          </p>
        </div>
        <div className="grid max-w-xl gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="pix-tipo">{t("Tipo de chave")}</Label>
            <select
              id="pix-tipo"
              value={form.tipo}
              disabled={travado}
              onChange={(e) => setForm((f) => ({ ...f, tipo: e.target.value as TipoDeChave }))}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              {TIPOS_DE_CHAVE.map((tipo) => (
                <option key={tipo} value={tipo}>
                  {t(ROTULO_DO_TIPO[tipo])}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pix-chave">{t("Chave")}</Label>
            <Input
              id="pix-chave"
              value={form.chave}
              maxLength={100}
              disabled={travado}
              aria-invalid={invalida || undefined}
              onChange={(e) => setForm((f) => ({ ...f, chave: e.target.value }))}
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="pix-titular">{t("Nome de quem recebe")}</Label>
            <Input
              id="pix-titular"
              value={form.titular}
              maxLength={120}
              disabled={travado}
              onChange={(e) => setForm((f) => ({ ...f, titular: e.target.value }))}
            />
          </div>
        </div>
        {invalida ? (
          <p role="alert" className="text-xs text-destructive">
            {t("Confira a chave Pix: ela não é válida para o tipo escolhido.")}
          </p>
        ) : null}
        {!podeMudar && (
          <p className="text-xs text-muted-foreground">{t("Só um administrador da organização pode mudar esta opção.")}</p>
        )}
      </Card>
      {podeMudar && (
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={travado || invalida || !form.chave.trim() || form.titular.trim().length < 2}>
            {isPending ? t("Salvando…") : t("Salvar chave Pix")}
          </Button>
          {temChave && (
            <Button type="button" variant="outline" disabled={travado} onClick={() => gravar(null)}>
              {t("Remover")}
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
