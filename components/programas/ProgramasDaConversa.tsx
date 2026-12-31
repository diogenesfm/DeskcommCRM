"use client";
/** Procurar um programa sem sair da conversa: achou, prepara a mensagem; não achou, solicita. */
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { DetalhesDoPrograma } from "@/components/programas/DetalhesDoPrograma";
import { CAMPO } from "@/components/programas/FormularioDePrograma";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { dataBr, type PedidoDoCliente, type Programa } from "@/lib/programas/lista";
import { hojeEmSaoPaulo } from "@/lib/renovacoes/lista";

/** O próximo dia útil, a sugestão de quando responder. */
export function proximoDiaUtil(hoje: string): string {
  const d = new Date(`${hoje}T12:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

export function ProgramasDaConversa({ conversaId, aoFechar }: { conversaId: string; aoFechar: () => void }) {
  const t = useT();
  const router = useRouter();
  const base = `/api/v1/conversations/${conversaId}/programas`;
  const [busca, setBusca] = useState("");
  const [solicitando, setSolicitando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const hoje = hojeEmSaoPaulo();
  const [v, setV] = useState({ programa: "", versao: "", sistema: "", uso: "", licenca: "", precisa_ate: "", responder_ate: proximoDiaUtil(hoje) });
  const mudar = (campo: keyof typeof v) => (e: { target: { value: string } }) => setV((a) => ({ ...a, [campo]: e.target.value }));
  const termo = busca.trim();
  const consulta = useQuery({
    queryKey: ["programas-da-conversa", conversaId, termo],
    queryFn: () => apiClient.get<{ data: { programas: Programa[]; total: number; pedidos: PedidoDoCliente[] } }>(`${base}?${new URLSearchParams({ busca: termo })}`),
    placeholderData: keepPreviousData,
  });
  const dados = consulta.data?.data;

  function abrir(url: string) {
    aoFechar();
    router.push(url);
  }
  async function preparar(alvo: { programa_id: string } | { pedido_id: string }) {
    setOcupado(true);
    try {
      const { data } = await apiClient.post<{ data: { url: string } }>(`${base}/mensagem`, alvo);
      abrir(data.url);
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Não consegui preparar a mensagem."));
      setOcupado(false);
    }
  }
  async function solicitar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    try {
      const { data } = await apiClient.post<{ data: { ja_pedido: boolean; url: string | null } }>(`${base}/solicitar`, {
        programa: v.programa, versao: v.versao || null, sistema: v.sistema || null, uso: v.uso || null,
        tem_licenca: v.licenca ? v.licenca === "sim" : null, precisa_ate: v.precisa_ate || null, responder_ate: v.responder_ate,
      });
      if (data.ja_pedido) toast.info(t("Este cliente já pediu este programa. A solicitação continua aberta."));
      else toast.success(t("Solicitação registrada, com tarefa para quem verifica."));
      if (data.url) abrir(data.url);
      else aoFechar();
    } catch (err) {
      toast.error(err instanceof Error ? t(err.message) : t("Não foi possível salvar."));
      setOcupado(false);
    }
  }

  return (
    <Dialog open onOpenChange={(a) => !a && aoFechar()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" data-testid="programas-da-conversa">
        <DialogHeader>
          <DialogTitle>{solicitando ? t("Solicitar programa") : t("Procurar programa")}</DialogTitle>
          <DialogDescription>{t("A mensagem fica pronta no campo de texto, e só sai quando você enviar.")}</DialogDescription>
        </DialogHeader>
        {solicitando ? (
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => void solicitar(e)}>
            <Label className="flex flex-col gap-1 sm:col-span-2">{t("Programa")}<Input required minLength={2} maxLength={120} value={v.programa} onChange={mudar("programa")} /></Label>
            <Label className="flex flex-col gap-1">{t("Versão")}<Input maxLength={80} value={v.versao} onChange={mudar("versao")} /></Label>
            <Label className="flex flex-col gap-1">
              {t("Sistema")}
              <select className={CAMPO} value={v.sistema} onChange={mudar("sistema")}>
                <option value="">{t("Não sei ainda")}</option>
                <option value="windows">Windows</option>
                <option value="mac">Mac</option>
              </select>
            </Label>
            <Label className="flex flex-col gap-1">
              {t("O cliente tem a licença?")}
              <select className={CAMPO} value={v.licenca} onChange={mudar("licenca")}>
                <option value="">{t("Não sei ainda")}</option>
                <option value="sim">{t("Sim")}</option>
                <option value="nao">{t("Não")}</option>
              </select>
            </Label>
            <Label className="flex flex-col gap-1">{t("Cliente precisa até")}<Input type="date" min={hoje} value={v.precisa_ate} onChange={mudar("precisa_ate")} /></Label>
            <Label className="flex flex-col gap-1 sm:col-span-2">{t("Para que usa")}<Input maxLength={300} value={v.uso} onChange={mudar("uso")} /></Label>
            <Label className="flex flex-col gap-1 sm:col-span-2">{t("Responder ao cliente até")}<Input type="date" required min={hoje} value={v.responder_ate} onChange={mudar("responder_ate")} /></Label>
            <p className="text-xs text-muted-foreground sm:col-span-2">{t("O que ficar em branco vira pergunta na mensagem.")}</p>
            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setSolicitando(false)} disabled={ocupado}>{t("Voltar")}</Button>
              <Button type="submit" disabled={ocupado}>{t("Solicitar")}</Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-3">
            <Input autoFocus type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={t("Nome do programa")} aria-label={t("Nome do programa")} />
            {consulta.isError && <p role="alert" className="text-sm text-destructive">{t("Não foi possível carregar a lista de programas.")}</p>}
            {!termo && dados && dados.pedidos.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-sm font-medium">{t("Pedidos deste cliente")}</h3>
                <ul className="space-y-2">
                  {dados.pedidos.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        {p.programa}{p.versao ? ` ${p.versao}` : ""}:{" "}
                        {p.situacao === "aberta" ? `${t("em verificação, responder até")} ${dataBr(p.responder_ate)}` : p.situacao === "conseguimos" ? t("conseguimos") : t("não conseguimos")}
                      </span>
                      {p.situacao !== "aberta" && (
                        <Button size="sm" disabled={ocupado} variant={p.mensagem_preparada_em ? "outline" : "default"} onClick={() => void preparar({ pedido_id: p.id })}>{t("Preparar mensagem")}</Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {termo && dados?.total === 0 && <p className="text-sm text-muted-foreground">{t("Este programa não está na lista. Não prometa ao cliente: solicite para a equipe verificar.")}</p>}
            {termo && (
              <ul className="space-y-2">
                {dados?.programas.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-start gap-2 rounded-lg border p-3">
                    <DetalhesDoPrograma programa={p} />
                    <Button size="sm" disabled={ocupado} onClick={() => void preparar({ programa_id: p.id })}>{t("Preparar mensagem")}</Button>
                  </li>
                ))}
              </ul>
            )}
            {termo && dados && (
              <Button
                variant={dados.total === 0 ? "default" : "outline"}
                onClick={() => {
                  setV((a) => ({ ...a, programa: termo }));
                  setSolicitando(true);
                }}
              >
                {t("Solicitar programa")}
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
