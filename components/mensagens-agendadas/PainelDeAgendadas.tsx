"use client";
/**
 * A lista da tela "Mensagens agendadas": filtros, editar e cancelar.
 * O formulário é o MESMO da conversa (`FormularioDeAgendamento`), e a rota
 * também: aqui não mora regra de validação nem de visibilidade.
 */
import Link from "next/link";
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  FormularioDeAgendamento,
  ResumoDoAgendamento,
  rotuloDaNovaTentativa,
  rotuloDoDesfecho,
  rotuloDoMotivo,
} from "@/components/inbox/MensagensAgendadas";
import { ReenviarAgendada } from "@/components/inbox/ReenviarAgendada";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { usePodeGerenciar } from "@/hooks/auth/usePermissao";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { desfechoDoAgendamento, podeCancelarAgendamento } from "@/lib/agendamento-mensagem/desfecho";
import type { AgendamentoDaLista, SituacaoDaLista } from "@/lib/agendamento-mensagem/lista";
import { apiClient } from "@/lib/api/client";
import { rotuloParaAEquipe } from "@/lib/contacts/rotulo-do-contato";
import { ChatCircle, PencilSimple, Trash } from "@/lib/ui/icons";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

const POR_PAGINA = 20;
const CLASSE_DO_CAMPO =
  "h-10 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground focus:outline-hidden focus:ring-2 focus:ring-ring";

interface Filtros {
  situacao: SituacaoDaLista;
  de: string;
  ate: string;
  canal: string;
  atendente: string;
}
const FILTROS_INICIAIS: Filtros = { situacao: "agendada", de: "", ate: "", canal: "", atendente: "" };

/** O dia escolhido, no fuso de quem olha (o mesmo em que a linha é mostrada). `ate` vira o começo do dia seguinte. */
export function buscaDosFiltros(f: Filtros, pagina: number): string {
  const busca = new URLSearchParams({
    limit: String(POR_PAGINA),
    offset: String(pagina * POR_PAGINA),
    situacao: f.situacao,
  });
  if (f.de) busca.set("de", new Date(`${f.de}T00:00`).toISOString());
  if (f.ate) {
    const fim = new Date(`${f.ate}T00:00`);
    fim.setDate(fim.getDate() + 1);
    busca.set("ate", fim.toISOString());
  }
  if (f.canal) busca.set("canal", f.canal);
  if (f.atendente) busca.set("atendente", f.atendente);
  return busca.toString();
}

function rotuloDaRecorrencia(r: AgendamentoDaLista["recorrencia"], dias: number | null | undefined, t: (s: string) => string): string | null {
  switch (r) {
    case "diaria":
      return t("Diária");
    case "semanal":
      return t("Semanal");
    case "quinzenal":
      return t("Quinzenal");
    case "mensal":
      return t("Mensal");
    case "trimestral":
      return t("Trimestral");
    case "semestral":
      return t("Semestral");
    case "anual":
      return t("Anual");
    case "a_cada_n_dias":
      return t("A cada {n} dias").replace("{n}", String(dias ?? ""));
    default:
      return null;
  }
}

export function PainelDeAgendadas() {
  const t = useT();
  const tag = useTagDeIdioma();
  const qc = useQueryClient();
  const [filtros, setFiltros] = useState<Filtros>(FILTROS_INICIAIS);
  const [pagina, setPagina] = useState(0);
  const [editando, setEditando] = useState<AgendamentoDaLista | null>(null);
  const [cancelando, setCancelando] = useState<AgendamentoDaLista | null>(null);
  const [enviando, setEnviando] = useState(false);
  const naTela = usePodeGerenciar("/app/mensagens-agendadas");
  const naInbox = usePodeGerenciar("/app/inbox");
  const podeGerenciar = naTela && naInbox;

  const canais = useChannelSessions();
  const membros = useAssignableMembers(true);
  const busca = buscaDosFiltros(filtros, pagina);
  const consulta = useQuery({
    queryKey: ["mensagens-agendadas-todos", "tela", busca],
    queryFn: () =>
      apiClient.get<{ data: AgendamentoDaLista[]; meta?: { total?: number | null; has_more?: boolean } }>(
        `/api/v1/mensagens-agendadas?${busca}`,
      ),
    staleTime: 0,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
  });
  const linhas = consulta.data?.data ?? [];
  const total = consulta.data?.meta?.total ?? null;

  const mudar = (parte: Partial<Filtros>) => {
    setPagina(0);
    setFiltros((f) => ({ ...f, ...parte }));
  };
  const periodoInvertido = Boolean(filtros.de && filtros.ate && filtros.de > filtros.ate);
  const filtrou = Object.keys(FILTROS_INICIAIS).some(
    (k) => filtros[k as keyof Filtros] !== FILTROS_INICIAIS[k as keyof Filtros],
  );

  /** A linha pode ter saído do filtro: a última da página leva de volta à anterior. */
  const atualizar = async () => {
    if (linhas.length <= 1 && pagina > 0) setPagina((p) => p - 1);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["mensagens-agendadas-todos"] }),
      qc.invalidateQueries({ queryKey: ["mensagens-agendadas"] }),
    ]);
  };

  const quando = (iso: string) => new Date(iso).toLocaleString(tag, { dateStyle: "short", timeStyle: "short" });
  const nomeDoCanal = (id: string | null | undefined) => {
    const canal = canais.data?.find((c) => c.id === id);
    return canal ? channelLabel(canal, t) : null;
  };
  const nomeDeQuemAgendou = (id: string | null | undefined) => {
    if (!membros.data) return null;
    const membro = membros.data.find((m) => m.user_id === id);
    return membro ? rotuloDoMembro(membro, t) : t("Fora da equipe");
  };

  async function cancelar(a: AgendamentoDaLista) {
    setEnviando(true);
    try {
      await apiClient.delete(`/api/v1/mensagens-agendadas/${a.id}`);
      toast.success(t("Mensagem agendada cancelada."));
    } catch {
      toast.error(t("Não consegui cancelar o agendamento."));
    } finally {
      setEnviando(false);
      setCancelando(null);
      // Também no erro: o motivo comum é ela já ter saído, e a lista estava velha.
      await atualizar();
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-5">
        <label className="col-span-2 flex flex-col gap-1 text-xs text-muted-foreground lg:col-span-1">
          {t("Situação")}
          <select
            aria-label={t("Situação")} className={CLASSE_DO_CAMPO}
            value={filtros.situacao}
            onChange={(e) => mudar({ situacao: e.target.value as SituacaoDaLista })}
          >
            <option value="agendada">{t("Agendadas")}</option>
            <option value="enviada">{t("Enviadas")}</option>
            <option value="falhou">{t("Com falha")}</option>
            <option value="cancelada">{t("Canceladas")}</option>
            <option value="todas">{t("Todas as situações")}</option>
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          {t("De")}
          <Input type="date" value={filtros.de} onChange={(e) => mudar({ de: e.target.value })} />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          {t("Até")}
          <Input type="date" value={filtros.ate} onChange={(e) => mudar({ ate: e.target.value })} />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          {t("Canal")}
          <select aria-label={t("Canal")} className={CLASSE_DO_CAMPO} value={filtros.canal} onChange={(e) => mudar({ canal: e.target.value })}>
            <option value="">{t("Todos os canais")}</option>
            {(canais.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {channelLabel(c, t)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          {t("Quem agendou")}
          <select aria-label={t("Quem agendou")} className={CLASSE_DO_CAMPO} value={filtros.atendente} onChange={(e) => mudar({ atendente: e.target.value })}>
            <option value="">{t("Todos os atendentes")}</option>
            {(membros.data ?? []).map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {rotuloDoMembro(m, t)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {periodoInvertido ? (
        <p role="alert" className="text-sm text-destructive">
          {t("A data final vem antes da inicial.")}
        </p>
      ) : null}

      {consulta.isPending ? (
        <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>
      ) : consulta.isError ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <p>{t("Não consegui carregar os envios.")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void consulta.refetch()}>
            {t("Tentar de novo")}
          </Button>
        </div>
      ) : linhas.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-md border border-dashed p-6 text-sm text-muted-foreground">
          <p>
            {filtrou
              ? t("Nenhum envio com estes filtros.")
              : t("Nada programado para sair. As mensagens que a equipe agendar nas conversas aparecem aqui.")}
          </p>
          {filtrou ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setPagina(0);
                setFiltros(FILTROS_INICIAIS);
              }}
            >
              {t("Limpar filtros")}
            </Button>
          ) : null}
        </div>
      ) : (
        <ul className="divide-y rounded-md border" data-testid="lista-de-agendadas">
          {linhas.map((a) => {
            const d = desfechoDoAgendamento(a);
            const motivo = a.status === "agendada" ? null : rotuloDoMotivo(a.motivo, t);
            const detalhes = [
              nomeDoCanal(a.channel_session_id),
              nomeDeQuemAgendou(a.created_by_user_id),
              rotuloDaRecorrencia(a.recorrencia, a.intervalo_dias, t),
              rotuloDaNovaTentativa(a.nova_tentativa_em, tag, t) ?? motivo,
            ].filter(Boolean);
            const cliente = rotuloParaAEquipe(a.contato, t);
            return (
              <li key={a.id} className="flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center sm:gap-4">
                <div className="flex items-center justify-between gap-2 sm:w-36 sm:shrink-0 sm:flex-col sm:items-start">
                  <span className="font-medium tabular-nums">{quando(a.scheduled_at)}</span>
                  <Badge variant={a.status === "agendada" ? "info" : d.tom}>
                    {a.status === "agendada" ? t("Agendada") : rotuloDoDesfecho(d.desfecho, t)}
                  </Badge>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium wrap-anywhere">{cliente}</p>
                  <p className="line-clamp-2 wrap-anywhere">
                    <ResumoDoAgendamento a={a} />
                  </p>
                  {detalhes.length ? <p className="text-xs text-muted-foreground wrap-anywhere">{detalhes.join(" · ")}</p> : null}
                </div>
                <div className="flex shrink-0 justify-end gap-1">
                  {podeGerenciar ? <ReenviarAgendada agendamento={a} onReenviada={atualizar} /> : null}
                  <Button asChild size="icon" variant="ghost" title={t("Abrir conversa")}>
                    <Link href={`/app/inbox?id=${a.conversation_id}`} aria-label={`${t("Abrir conversa")}: ${cliente}`}>
                      <ChatCircle size={16} aria-hidden />
                    </Link>
                  </Button>
                  {podeGerenciar && podeCancelarAgendamento(a) ? (
                    <>
                      {a.status === "agendada" ? (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        title={t("Editar agendamento")}
                        aria-label={`${t("Editar agendamento")}: ${cliente}`}
                        onClick={() => setEditando(a)}
                      >
                        <PencilSimple size={16} aria-hidden />
                      </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        title={t("Cancelar mensagem agendada")}
                        aria-label={`${t("Cancelar mensagem agendada")}: ${cliente}`}
                        onClick={() => setCancelando(a)}
                      >
                        <Trash size={16} aria-hidden />
                      </Button>
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {linhas.length > 0 || pagina > 0 ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {t("Página")} {pagina + 1}
            {total !== null ? ` · ${t("{n} no total").replace("{n}", String(total))}` : ""}
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}>
              {t("Anterior")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!consulta.data?.meta?.has_more || consulta.isPlaceholderData}
              onClick={() => setPagina((p) => p + 1)}
            >
              {t("Próxima")}
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog open={editando !== null} onOpenChange={(aberto) => !aberto && setEditando(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("Editar agendamento")}</DialogTitle>
          </DialogHeader>
          {editando ? (
            <FormularioDeAgendamento
              key={editando.id}
              inicial={editando}
              conversationId={editando.conversation_id}
              textoInicial=""
              onCancelar={() => setEditando(null)}
              onSalvo={async () => {
                setEditando(null);
                await atualizar();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={cancelando !== null} onOpenChange={(aberto) => !aberto && !enviando && setCancelando(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Cancelar esta mensagem agendada?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelando ? `${rotuloParaAEquipe(cancelando.contato, t)} · ${quando(cancelando.scheduled_at)}. ` : ""}
              {cancelando?.recorrencia && cancelando.recorrencia !== "nenhuma"
                ? t("A repetição inteira para aqui: nenhum envio futuro sai.")
                : t("Ela não será enviada ao cliente.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={enviando}>{t("Voltar")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={enviando}
              onClick={(e) => {
                e.preventDefault();
                if (cancelando) void cancelar(cancelando);
              }}
            >
              {t("Cancelar mensagem")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
