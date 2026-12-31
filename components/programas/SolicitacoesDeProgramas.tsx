"use client";
/** O que os clientes pediram e ainda não há: quem recebe, e a resposta. O nome do cliente fica na conversa. */
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { CAMPO, FormularioDePrograma } from "@/components/programas/FormularioDePrograma";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { apiClient } from "@/lib/api/client";
import type { Resposta, SolicitacaoDaTela } from "@/lib/programas/banco";
import { ROTULO_DO_SISTEMA, dataBr } from "@/lib/programas/lista";

function NaoConseguimos({ programa, aoFechar, aoSalvar }: { programa: string; aoFechar: () => void; aoSalvar: (r: Resposta) => Promise<boolean> }) {
  const t = useT();
  const [motivo, setMotivo] = useState("");
  const [alternativa, setAlternativa] = useState("");
  const [salvando, setSalvando] = useState(false);
  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    if (await aoSalvar({ resultado: "nao_conseguimos", motivo: motivo.trim(), alternativa: alternativa.trim() || null })) aoFechar();
    else setSalvando(false);
  }
  return (
    <Dialog open onOpenChange={(a) => !a && aoFechar()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("Não conseguimos")}: {programa}</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={(e) => void salvar(e)}>
          <Label className="flex flex-col gap-1">
            {t("Motivo, como o cliente vai ler depois de \"porque\"")}
            <Input required minLength={3} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder={t("o fabricante não oferece mais o instalador")} />
          </Label>
          <Label className="flex flex-col gap-1">{t("Alternativa (opcional)")}<Input maxLength={120} value={alternativa} onChange={(e) => setAlternativa(e.target.value)} /></Label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={aoFechar}>{t("Cancelar")}</Button>
            <Button type="submit" disabled={salvando}>{t("Salvar")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SolicitacoesDeProgramas() {
  const t = useT();
  const qc = useQueryClient();
  const orgId = useAuth().activeOrg?.orgId;
  const [respondendo, setRespondendo] = useState<{ s: SolicitacaoDaTela; conseguimos: boolean } | null>(null);
  const consulta = useQuery({
    queryKey: ["programas", orgId, "solicitacoes"],
    queryFn: () => apiClient.get<{ data: { abertas: SolicitacaoDaTela[]; respondidas: SolicitacaoDaTela[]; responsavel_id: string | null } }>("/api/v1/programas/solicitacoes"),
  });
  const dados = consulta.data?.data;
  const equipe = useAssignableMembers(true).data ?? [];
  const gestores = equipe.filter((m) => m.role === "manager" || m.role === "admin");
  const atualizar = () => qc.invalidateQueries({ queryKey: ["programas"] });
  const falhou = (e: unknown) => {
    toast.error(e instanceof Error ? t(e.message) : t("Não foi possível salvar."));
    return false;
  };

  async function escolher(responsavel_id: string | null) {
    try {
      await apiClient.put("/api/v1/programas/responsavel", { responsavel_id });
      await atualizar();
    } catch (e) {
      falhou(e);
    }
  }
  async function responder(id: string, resposta: Resposta) {
    try {
      const { data } = await apiClient.post<{ data: { avisados: number; sem_aviso: number } }>(`/api/v1/programas/solicitacoes/${id}/resposta`, resposta);
      if (data.sem_aviso > 0) toast.warning(t("Resposta salva, mas {n} tarefas de aviso não foram criadas. Avise a equipe.").replace("{n}", String(data.sem_aviso)));
      else toast.success(t("Resposta salva. Quem pediu recebeu a tarefa de responder ao cliente."));
      await atualizar();
      return true;
    } catch (e) {
      return falhou(e);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Label className="flex max-w-sm flex-col gap-1">
        {t("Quem recebe as solicitações")}
        <select className={CAMPO} value={dados?.responsavel_id ?? ""} disabled={!dados} onChange={(e) => void escolher(e.target.value || null)}>
          <option value="">{t("Quem fez o pedido")}</option>
          {gestores.map((m) => <option key={m.user_id} value={m.user_id}>{m.full_name ?? t("Sem nome")}</option>)}
        </select>
      </Label>
      {consulta.isError && <p role="alert" className="text-sm text-destructive">{t("Não foi possível carregar as solicitações.")}</p>}
      {dados?.abertas.length === 0 && <p className="text-sm text-muted-foreground">{t("Nenhuma solicitação aberta.")}</p>}
      <ul className="flex flex-col gap-2">
        {dados?.abertas.map((s) => (
          <li key={s.id} className="space-y-2 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-medium wrap-anywhere">{s.programa}</p>
              <Badge variant="outline">{s.pedidos.length === 1 ? t("1 cliente pediu") : t("{n} clientes pediram").replace("{n}", String(s.pedidos.length))}</Badge>
              <div className="ml-auto flex gap-2">
                <Button size="sm" onClick={() => setRespondendo({ s, conseguimos: true })}>{t("Conseguimos")}</Button>
                <Button size="sm" variant="outline" onClick={() => setRespondendo({ s, conseguimos: false })}>{t("Não conseguimos")}</Button>
              </div>
            </div>
            <ul className="space-y-1 text-muted-foreground">
              {s.pedidos.map((p) => (
                <li key={p.id} className="wrap-anywhere">
                  {[
                    p.versao && `${t("Versão")} ${p.versao}`,
                    p.sistema && ROTULO_DO_SISTEMA[p.sistema],
                    p.tem_licenca !== null && (p.tem_licenca ? t("Tem a licença") : t("Sem licença")),
                    p.uso,
                    p.precisa_ate && `${t("Precisa até")} ${dataBr(p.precisa_ate)}`,
                    `${t("Responder até")} ${dataBr(p.responder_ate)}`,
                  ].filter(Boolean).join(" · ")}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {dados && dados.respondidas.length > 0 && (
        <details className="text-sm">
          <summary>{t("Últimas respondidas")}</summary>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {dados.respondidas.map((s) => (
              <li key={s.id} className="wrap-anywhere">{s.programa}: {s.situacao === "conseguimos" ? t("Conseguimos") : `${t("Não conseguimos")} (${s.motivo})`}</li>
            ))}
          </ul>
        </details>
      )}
      {respondendo?.conseguimos && (
        <FormularioDePrograma
          titulo={t("Conseguimos: pôr na lista")}
          descricao={t("O programa entra na lista e a mensagem para o cliente fica pronta na conversa.")}
          inicial={{ nome: respondendo.s.programa, versoes: respondendo.s.pedidos.find((p) => p.versao)?.versao ?? null }}
          aoFechar={() => setRespondendo(null)}
          aoSalvar={(programa) => responder(respondendo.s.id, { resultado: "conseguimos", programa })}
        />
      )}
      {respondendo && !respondendo.conseguimos && <NaoConseguimos programa={respondendo.s.programa} aoFechar={() => setRespondendo(null)} aoSalvar={(r) => responder(respondendo.s.id, r)} />}
    </div>
  );
}
