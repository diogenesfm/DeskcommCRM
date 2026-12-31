"use client";

/** O que conta no número vermelho de mensagens não lidas (menu e ícone do app). Escolha de cada pessoa. */
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useState } from "react";

import { carregarContagemDeNaoLidas, updateContagemDeNaoLidas } from "@/app/actions/settings/updateContagemDeNaoLidas";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { CONTAGEM_PADRAO, type ContagemDeNaoLidas } from "@/lib/inbox/contagem-de-nao-lidas";

export function ContagemDeNaoLidasCard() {
  const t = useT();
  const qc = useContext(QueryClientContext);
  const [escolha, setEscolha] = useState<ContagemDeNaoLidas>(CONTAGEM_PADRAO);
  const [pronta, setPronta] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    let vivo = true;
    carregarContagemDeNaoLidas()
      .then((lida) => {
        if (!vivo) return;
        if (lida) setEscolha(lida);
        setPronta(lida !== null);
        setErro(lida === null);
      })
      .catch(() => vivo && setErro(true));
    return () => {
      vivo = false;
    };
  }, []);

  async function mudar(item: keyof ContagemDeNaoLidas, ligado: boolean) {
    const anterior = escolha;
    const proxima = { ...escolha, [item]: ligado };
    setEscolha(proxima);
    setSalvando(true);
    setErro(false);
    const { ok } = await updateContagemDeNaoLidas(proxima).catch(() => ({ ok: false }));
    if (ok) await qc?.invalidateQueries({ queryKey: ["conversation-counts"] });
    else {
      setEscolha(anterior);
      setErro(true);
    }
    setSalvando(false);
  }

  const itens: Array<{ item: keyof ContagemDeNaoLidas; rotulo: string }> = [
    { item: "clientes", rotulo: t("Clientes") },
    { item: "grupos", rotulo: t("Grupos") },
    { item: "fornecedores", rotulo: t("Fornecedores") },
    { item: "equipe", rotulo: t("Equipe") },
    { item: "spam", rotulo: t("Spam") },
    { item: "encerradas", rotulo: t("Conversas fechadas e arquivadas") },
  ];

  return (
    <Card className="p-6" data-testid="contagem-de-nao-lidas">
      <h2 className="text-base font-semibold">{t("O que conta no número vermelho")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {t(
          "Escolha quais mensagens não lidas entram no número do menu e no do ícone do app. Vale só para você. As conversas continuam na lista, com o próprio número.",
        )}
      </p>
      {itens.map(({ item, rotulo }) => (
        <div key={item} className="mt-4 flex items-center justify-between gap-4">
          <Label htmlFor={`contagem-${item}`} className="font-normal">
            {rotulo}
          </Label>
          <Switch
            id={`contagem-${item}`}
            data-testid={`contagem-${item}`}
            checked={escolha[item]}
            disabled={!pronta || salvando}
            onCheckedChange={(ligado) => void mudar(item, ligado)}
          />
        </div>
      ))}
      {erro ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {pronta ? t("Não foi possível salvar. Tente de novo.") : t("Não foi possível carregar a sua escolha. Recarregue a página.")}
        </p>
      ) : null}
    </Card>
  );
}
