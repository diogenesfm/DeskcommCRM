"use client";

/**
 * MENSAGENS AGENDADAS — botão ao lado do Enviar e popup da CONVERSA:
 *  - as agendadas pendentes (padrão), com editar e cancelar;
 *  - "Relatório": as que já tiveram desfecho, com o status real da mensagem;
 *  - "Exibir todos": os envios de TODAS as conversas que a pessoa enxerga,
 *    paginados, com o nome do cliente (segunda parte da #3118).
 *
 * Primeira parte da #3118 (contribuição de @DIOGRO83): envio único, só nas
 * conversas que o atendente já enxerga. A régua da segunda parte é a MESMA: a
 * lista cruza a empresa pela RLS da conversa — quem não enxerga a conversa não
 * vê o envio dela, e o envio agendado por um colega aparece para quem enxerga a
 * conversa. Repetição segue fora deste recorte.
 */
import Link from "next/link";
import { useRef, useState } from "react";
import { CalendarClock, History, Plus, Users, X } from "lucide-react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { rotuloParaAEquipe } from "@/lib/contacts/rotulo-do-contato";
import { Paperclip, PencilSimple, Trash } from "@/lib/ui/icons";
import { usePermissao } from "@/hooks/auth/usePermissao";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { desfechoDoAgendamento, podeCancelarAgendamento, type Desfecho } from "@/lib/agendamento-mensagem/desfecho";
import {
  dataDoAtalho,
  momentoDoAtalho,
  momentoPadraoDoFormulario,
  type AtalhoDeData,
  type AtalhoDeHora,
} from "@/lib/agendamento-mensagem/atalhos";
import { anexosDaLinha, indiceComLegenda, MAX_ANEXOS, type AnexoAgendado, type LinhaComAnexos } from "@/lib/agendamento-mensagem/anexos";
import type { MidiaDoAgendamento } from "@/lib/agendamento-mensagem/schema";
import { ReenviarAgendada } from "@/components/inbox/ReenviarAgendada";
import { BarraDeFormatacao, atalhoDeTeclado } from "@/components/inbox/composer/BarraDeFormatacao";

export interface Agendamento {
  id: string;
  title: string | null;
  body: string;
  scheduled_at: string;
  /** Série: recorrência, intervalo (só em "a cada N dias"), início e término locais, e o fuso. */
  recorrencia?: "nenhuma" | "diaria" | "semanal" | "quinzenal" | "mensal" | "trimestral" | "semestral" | "anual" | "a_cada_n_dias";
  intervalo_dias?: number | null;
  inicio_local?: string | null;
  termino_local?: string | null;
  tz?: string | null;
  status: "agendada" | "encaminhada" | "falhou" | "cancelada";
  se_desconectado: "esperar" | "cancelar";
  motivo: string | null;
  mensagem: { status: string } | null;
  midia_path?: string | null;
  midia_tipo?: "image" | "video" | "audio" | "document" | null;
  midia_mime?: string | null;
  midia_nome?: string | null;
  midia_tamanho?: number | null;
  anexos_extras?: AnexoAgendado[] | null;
  nova_tentativa_em?: string | null;
  /** Só na visão "Exibir todos": o cliente da conversa, para a linha dizer de quem é. */
  contato?: { name: string | null; display_name?: string | null; address_book_name?: string | null; phone_number: string | null } | null;
}

/** Tamanho da página, espelhando `LIMITE_PADRAO` de `lib/agendamento-mensagem/lista.ts`. */
const TAMANHO_DA_PAGINA = 20;

/** Texto de cada desfecho e de cada motivo — `t()` com literal, nunca chave montada em runtime. */
export function rotuloDoDesfecho(d: Desfecho, t: (texto: string) => string): string {
  switch (d) {
    case "enviada":
      return t("Enviada");
    case "falhou":
      return t("Falhou");
    case "cancelada":
      return t("Cancelada");
    case "na_fila":
      return t("Na fila de envio");
  }
}

export function rotuloDoMotivo(motivo: string | null, t: (texto: string) => string): string | null {
  switch (motivo) {
    case "cancelada_pelo_atendente":
      return t("cancelada na conversa");
    case "numero_desconectado":
      return t("o número estava desconectado");
    case "sem_acesso":
      return t("quem agendou não tem mais acesso");
    case "contato_anonimizado":
      return t("contato anonimizado");
    case "envio_recusado":
      return t("envio recusado, o motivo está na conversa");
    case "midia_indisponivel":
      return t("o anexo não foi encontrado");
    case "pode_ter_chegado":
      return t("sem confirmação de entrega, pode ter chegado");
    default:
      return motivo;
  }
}

/** Linha da lista: título, texto ou, sem os dois, o nome do anexo; com clipe e a quantidade quando há mais de um. */
export function ResumoDoAgendamento({ a }: { a: { title: string | null; body: string } & LinhaComAnexos }) {
  const t = useT();
  const anexos = anexosDaLinha(a);
  const texto = a.title || a.body || a.midia_nome || (anexos.length > 0 ? t("Anexo") : t("Mensagem"));
  return (
    <>
      {anexos.length > 0 ? <Paperclip size={14} className="mr-1 inline" aria-label={t("Anexo")} /> : null}
      {texto}
      {anexos.length > 1 ? ` · ${t("{n} anexos").replace("{n}", String(anexos.length))}` : ""}
    </>
  );
}

/** "tentando de novo às 14:33", enquanto o CRM ainda vai tentar sozinho. */
export function rotuloDaNovaTentativa(iso: string | null | undefined, tag: string, t: (texto: string) => string): string | null {
  if (!iso) return null;
  const hora = new Date(iso).toLocaleTimeString(tag, { hour: "2-digit", minute: "2-digit" });
  return t("não saiu, tentando de novo às {hora}").replace("{hora}", hora);
}

const chave = (conversationId: string) => ["mensagens-agendadas", conversationId] as const;
const chaveDaEmpresa = (pagina: number) => ["mensagens-agendadas-todos", pagina] as const;

/**
 * "Exibir todos": uma página de envios da empresa inteira, mas só das conversas
 * que a sessão enxerga — a régua é a RLS da conversa, no servidor. `limit` vai
 * explícito na query: sem ele o servidor cai no padrão dele, não no da tela.
 */
function useAgendamentosDaEmpresa(pagina: number, ativo: boolean) {
  return useQuery({
    queryKey: chaveDaEmpresa(pagina),
    queryFn: () =>
      apiClient.get<{ data: Agendamento[]; meta?: { total?: number | null; has_more?: boolean } }>(
        `/api/v1/mensagens-agendadas?limit=${TAMANHO_DA_PAGINA}&offset=${pagina * TAMANHO_DA_PAGINA}`,
      ),
    enabled: ativo,
    staleTime: 0,
    retry: 3,
    refetchOnWindowFocus: true,
  });
}

function useAgendamentos(conversationId: string) {
  return useQuery({
    queryKey: chave(conversationId),
    queryFn: () =>
      apiClient.get<{ data: Agendamento[] }>(
        `/api/v1/mensagens-agendadas?conversation_id=${encodeURIComponent(conversationId)}`,
      ),
    staleTime: 0,
    retry: 3,
    refetchOnWindowFocus: true,
  });
}

/** Uma ocorrência já tratada de uma série (segunda parte da #3118): o histórico, uma linha por envio. */
interface OcorrenciaLinha {
  id: string;
  prevista_para: string;
  status: "encaminhada" | "falhou" | "cancelada";
  motivo: string | null;
  mensagem: { status: string } | null;
  agendamento: { title: string | null; body: string; midia_nome?: string | null; recorrencia: string } | null;
}

/** Histórico das ocorrências da conversa. Filha da chave da conversa: quando a conversa muda, este cache acompanha. */
function useOcorrencias(conversationId: string, ativo: boolean) {
  return useQuery({
    queryKey: [...chave(conversationId), "ocorrencias"] as const,
    queryFn: () =>
      apiClient.get<{ data: OcorrenciaLinha[] }>(
        `/api/v1/mensagens-agendadas/ocorrencias?conversation_id=${encodeURIComponent(conversationId)}`,
      ),
    enabled: ativo,
    staleTime: 0,
    retry: 3,
    refetchOnWindowFocus: true,
  });
}

/** Botão ao lado do Enviar, com o número de mensagens agendadas pendentes da conversa. */
/**
 * O estado de aberto mora no Composer. A porta garantida é o item do "+"
 * (AttachMenu), presente em qualquer largura; este botão só aparece quando a
 * LINHA do composer tem 28rem ou mais (container query, não breakpoint de
 * tela). Abaixo disso o ícone a mais quebra o placeholder em duas linhas — a
 * 375px no celular e também a 1280px com o painel do contato aberto, onde a
 * coluna fica estreita com a janela larga.
 *
 * O número é medido: com o botão, a largura útil do campo é a da linha menos
 * ~246px, e o placeholder pede 162px. A 1280px com o painel aberto a linha
 * mede 400px — exatamente 25rem, o limiar anterior, que deixou o botão
 * aparecer e o texto quebrar. 28rem deixa ~40px de folga.
 *
 * O diálogo continua montado aqui, então as duas portas abrem o mesmo.
 */
export function MensagensAgendadasBotao({
  conversationId,
  textoInicial,
  aberto,
  onAbertoChange,
}: {
  conversationId: string;
  textoInicial?: string;
  aberto: boolean;
  onAbertoChange: (v: boolean) => void;
}) {
  const t = useT();
  const consulta = useAgendamentos(conversationId);
  const pendentes = (consulta.data?.data ?? []).filter((a) => a.status === "agendada").length;

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="relative hidden shrink-0 @min-[28rem]:inline-flex"
        onClick={() => onAbertoChange(true)}
        aria-label={t("Mensagens agendadas")}
        title={t("Mensagens agendadas")}
        data-testid="botao-mensagens-agendadas"
      >
        <CalendarClock className="size-5" aria-hidden />
        {pendentes ? (
          <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-primary px-1 text-[10px] leading-4 text-primary-foreground">
            {pendentes}
          </span>
        ) : null}
      </Button>
      {aberto && (
        <MensagensAgendadasDialog conversationId={conversationId} textoInicial={textoInicial ?? ""} onOpenChange={onAbertoChange} />
      )}
    </>
  );
}

function MensagensAgendadasDialog({
  conversationId,
  textoInicial,
  onOpenChange,
}: {
  conversationId: string;
  textoInicial: string;
  onOpenChange: (v: boolean) => void;
}) {
  const t = useT();
  const tag = useTagDeIdioma();
  const qc = useQueryClient();
  const consulta = useAgendamentos(conversationId);
  const [relatorio, setRelatorio] = useState(false);
  const [editando, setEditando] = useState<Agendamento | "novo" | null>(null);
  const [verTodos, setVerTodos] = useState(false);
  const [pagina, setPagina] = useState(0);
  const temTelaCompleta = usePermissao("/app/mensagens-agendadas") !== "nenhum";
  const empresa = useAgendamentosDaEmpresa(pagina, verTodos && !editando);
  const listaDaEmpresa = empresa.data?.data ?? [];

  const todos = consulta.data?.data ?? [];
  const pendentes = todos.filter((a) => a.status === "agendada");
  const historico = todos.filter((a) => a.status !== "agendada");
  const ocorrencias = useOcorrencias(conversationId, relatorio);
  const historicoDasSeries = ocorrencias.data?.data ?? [];
  const quando = (iso: string) => new Date(iso).toLocaleString(tag, { dateStyle: "short", timeStyle: "short" });
  const novaTentativa = (a: Agendamento) => {
    const rotulo = rotuloDaNovaTentativa(a.nova_tentativa_em, tag, t);
    return rotulo ? ` · ${rotulo}` : "";
  };
  const atualizar = () => qc.invalidateQueries({ queryKey: chave(conversationId) });
  /** O reenvio muda também a lista da empresa e a bolha na conversa. */
  const atualizarTudo = () =>
    Promise.all(
      [["mensagens-agendadas"], ["mensagens-agendadas-todos"], ["messages"]].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );

  async function cancelar(id: string) {
    try {
      await apiClient.delete(`/api/v1/mensagens-agendadas/${id}`);
      toast.success(t("Mensagem agendada cancelada."));
      await atualizar();
    } catch {
      toast.error(t("Não consegui cancelar o agendamento."));
    }
  }

  const titulo = editando
    ? editando === "novo"
      ? t("Criar agendamento")
      : t("Editar agendamento")
    : verTodos
      ? t("Envios de todos os clientes")
      : relatorio
        ? t("Relatório")
        : t("Mensagens agendadas");

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
        </DialogHeader>

        {editando ? (
          <FormularioDeAgendamento
            key={editando === "novo" ? "novo" : editando.id}
            inicial={editando === "novo" ? undefined : editando}
            conversationId={conversationId}
            textoInicial={textoInicial}
            onCancelar={() => setEditando(null)}
            onSalvo={async () => {
              setEditando(null);
              await atualizar();
            }}
          />
        ) : (
          <div className="space-y-3">
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant={verTodos ? "secondary" : "outline"}
                size="sm"
                aria-pressed={verTodos}
                onClick={() => {
                  setRelatorio(false);
                  setPagina(0);
                  setVerTodos((v) => !v);
                }}
                data-testid="agendadas-exibir-todos"
              >
                <Users className="mr-1 size-4" aria-hidden />
                {verTodos ? t("Só desta conversa") : t("Exibir todos")}
              </Button>
              <Button
                type="button"
                variant={relatorio ? "secondary" : "outline"}
                size="sm"
                aria-pressed={relatorio}
                onClick={() => {
                  setVerTodos(false);
                  setRelatorio((r) => !r);
                }}
              >
                <History className="mr-1 size-4" aria-hidden />
                {relatorio ? t("Ocultar") : t("Relatório")}
              </Button>
            </div>

            {verTodos ? (
              <>
                {empresa.isPending ? (
                  <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>
                ) : empresa.isError ? (
                  <p className="text-sm text-muted-foreground">{t("Não consegui carregar os envios.")}</p>
                ) : listaDaEmpresa.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("Nenhum envio agendado nas conversas que você enxerga.")}
                  </p>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {listaDaEmpresa.map((a) => {
                      const d = desfechoDoAgendamento(a);
                      return (
                        <li key={a.id} className="flex items-center gap-3 p-3 text-sm">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium"><ResumoDoAgendamento a={a} /></p>
                            {/* Sem `truncate`, como o subtítulo do histórico logo abaixo: com
                                ele, a 375px o popup passava a rolar de lado (scrollWidth 381 x
                                373, medido na prova de tela do #4604). Quebrar a linha cabe. */}
                            <p className="text-xs text-muted-foreground">
                              {rotuloParaAEquipe(a.contato, t)} · {quando(a.scheduled_at)}
                              {novaTentativa(a)}
                            </p>
                          </div>
                          <Badge variant={a.status === "agendada" ? "info" : d.tom}>
                            {a.status === "agendada" ? t("Agendada") : rotuloDoDesfecho(d.desfecho, t)}
                          </Badge>
                          <ReenviarAgendada agendamento={a} onReenviada={atualizarTudo} />
                        </li>
                      );
                    })}
                  </ul>
                )}
                {temTelaCompleta ? (
                  <Button asChild variant="link" size="sm" className="h-auto p-0">
                    <Link href="/app/mensagens-agendadas">{t("Filtrar, editar e cancelar na tela completa")}</Link>
                  </Button>
                ) : null}
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">
                    {t("Página")} {pagina + 1}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pagina === 0}
                      onClick={() => setPagina((p) => Math.max(0, p - 1))}
                    >
                      {t("Anterior")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!empresa.data?.meta?.has_more}
                      onClick={() => setPagina((p) => p + 1)}
                    >
                      {t("Próxima")}
                    </Button>
                  </div>
                </div>
              </>
            ) : consulta.isPending ? (
              <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>
            ) : relatorio ? (
              historico.length === 0 && historicoDasSeries.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("Nenhum envio agendado saiu desta conversa ainda.")}</p>
              ) : (
                <div className="space-y-3">
                  {historicoDasSeries.length > 0 && (
                    <ul className="divide-y rounded-md border">
                      {historicoDasSeries.map((o) => {
                        const d = desfechoDoAgendamento({ status: o.status, mensagem: o.mensagem });
                        const motivo = rotuloDoMotivo(o.motivo, t);
                        return (
                          <li key={o.id} className="flex items-center gap-3 p-3 text-sm">
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium">{o.agendamento?.title || o.agendamento?.body || o.agendamento?.midia_nome || t("Mensagem")}</p>
                              <p className="text-xs text-muted-foreground">
                                {quando(o.prevista_para)}
                                {o.agendamento && o.agendamento.recorrencia !== "nenhuma" ? ` · ${t("repetição")}` : ""}
                                {motivo ? ` · ${motivo}` : ""}
                              </p>
                            </div>
                            <Badge variant={d.tom}>{rotuloDoDesfecho(d.desfecho, t)}</Badge>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {historico.length > 0 && (
                    <ul className="divide-y rounded-md border">
                      {historico.map((a) => {
                        const d = desfechoDoAgendamento(a);
                        const motivo = rotuloDoMotivo(a.motivo, t);
                        return (
                          <li key={a.id} className="flex items-center gap-3 p-3 text-sm">
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium"><ResumoDoAgendamento a={a} /></p>
                              <p className="text-xs text-muted-foreground">
                                {quando(a.scheduled_at)}
                                {novaTentativa(a) || (motivo ? ` · ${motivo}` : "")}
                              </p>
                            </div>
                            <Badge variant={d.tom}>{rotuloDoDesfecho(d.desfecho, t)}</Badge>
                            <ReenviarAgendada agendamento={a} onReenviada={atualizarTudo} />
                            {podeCancelarAgendamento(a) ? (
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                aria-label={t("Cancelar mensagem agendada")}
                                title={t("Cancelar mensagem agendada")}
                                onClick={() => void cancelar(a.id)}
                              >
                                <Trash size={16} weight="regular" aria-hidden />
                              </Button>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )
            ) : pendentes.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("Nenhuma mensagem agendada nesta conversa.")}</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {pendentes.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 p-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium"><ResumoDoAgendamento a={a} /></p>
                      <p className="text-xs text-muted-foreground">
                        {quando(a.scheduled_at)}
                        {novaTentativa(a)}
                        {a.se_desconectado === "cancelar"
                          ? ` · ${
                              a.recorrencia !== "nenhuma"
                                ? t("pula esta vez se o número estiver desconectado")
                                : t("cancela se o número estiver desconectado")
                            }`
                          : ""}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={t("Editar agendamento")}
                      title={t("Editar agendamento")}
                      onClick={() => setEditando(a)}
                    >
                      <PencilSimple size={16} weight="regular" aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={t("Cancelar mensagem agendada")}
                      title={t("Cancelar mensagem agendada")}
                      onClick={() => void cancelar(a.id)}
                    >
                      <Trash size={16} weight="regular" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            {!relatorio && !verTodos && (
              <div className="flex justify-end">
                <Button type="button" onClick={() => setEditando("novo")}>
                  <Plus className="mr-1 size-4" aria-hidden /> {t("Adicionar")}
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Os mesmos tipos do "Anexar" da conversa; quem valida de verdade é a rota. */
const ARQUIVOS_ACEITOS = "image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.xml";

/** Data e hora no fuso do navegador, no formato dos campos `date` e `time`. */
function partesLocais(iso: string): { data: string; hora: string } {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return { data: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hora: `${p(d.getHours())}:${p(d.getMinutes())}` };
}

/** Formulário de criação ou, quando recebe `inicial`, de edição (PATCH). Também na tela `/app/mensagens-agendadas`. */
export function FormularioDeAgendamento({
  inicial,
  conversationId,
  textoInicial,
  onCancelar,
  onSalvo,
}: {
  inicial?: Agendamento;
  conversationId: string;
  textoInicial: string;
  onCancelar: () => void;
  onSalvo: () => Promise<void>;
}) {
  const t = useT();
  // A série guarda a hora de parede (`inicio_local`); linha antiga, sem série, cai no `scheduled_at`.
  const inicio = inicial
    ? inicial.inicio_local
      ? { data: inicial.inicio_local.slice(0, 10), hora: inicial.inicio_local.slice(11, 16) }
      : partesLocais(inicial.scheduled_at)
    : momentoPadraoDoFormulario();
  const [titulo, setTitulo] = useState(inicial?.title ?? "");
  const [texto, setTexto] = useState(inicial ? inicial.body : textoInicial);
  const [data, setData] = useState(inicio.data);
  const [hora, setHora] = useState(inicio.hora);
  const [recorrencia, setRecorrencia] = useState<string>(inicial?.recorrencia ?? "nenhuma");
  const [intervaloDias, setIntervaloDias] = useState(inicial?.intervalo_dias ? String(inicial.intervalo_dias) : "");
  const [temTermino, setTemTermino] = useState(Boolean(inicial?.termino_local));
  const [termino, setTermino] = useState(inicial?.termino_local ? inicial.termino_local.slice(0, 10) : "");
  const [seDesconectado, setSeDesconectado] = useState<"esperar" | "cancelar">(inicial?.se_desconectado ?? "esperar");
  const [salvando, setSalvando] = useState(false);
  const campoDoTexto = useRef<HTMLTextAreaElement>(null);
  const campoDoArquivo = useRef<HTMLInputElement>(null);
  const [anexos, setAnexos] = useState<MidiaDoAgendamento[]>(() => (inicial ? anexosDaLinha(inicial) : []));
  const [enviandoArquivo, setEnviandoArquivo] = useState(false);

  async function anexar(escolhidos: File[]) {
    if (escolhidos.length === 0) return;
    const cabem = MAX_ANEXOS - anexos.length;
    if (escolhidos.length > cabem) toast.error(t("São no máximo {n} anexos por mensagem.").replace("{n}", String(MAX_ANEXOS)));
    setEnviandoArquivo(true);
    // Um de cada vez, na ordem escolhida: é a ordem em que o cliente recebe.
    for (const arquivo of escolhidos.slice(0, cabem)) await subir(arquivo);
    setEnviandoArquivo(false);
    if (campoDoArquivo.current) campoDoArquivo.current.value = "";
  }

  async function subir(arquivo: File) {
    try {
      const form = new FormData();
      form.append("file", arquivo);
      const res = await fetch("/api/v1/mensagens-agendadas/midia", { method: "POST", body: form, credentials: "same-origin" });
      const json = (await res.json().catch(() => null)) as { data?: MidiaDoAgendamento; error?: { message?: string } } | null;
      if (!res.ok || !json?.data) {
        toast.error(json?.error?.message ?? t("Não consegui anexar o arquivo."), { description: arquivo.name });
        return;
      }
      const { path, tipo, mime, nome, tamanho } = json.data;
      setAnexos((atuais) => [...atuais, { path, tipo, mime, nome, tamanho }]);
    } catch {
      toast.error(t("Não consegui anexar o arquivo."), { description: arquivo.name });
    }
  }

  const atalhosDeData: Array<{ id: AtalhoDeData; rotulo: string }> = [
    { id: "amanha", rotulo: t("Amanhã") },
    { id: "proxima_segunda", rotulo: t("Próxima segunda") },
    { id: "proxima_semana", rotulo: t("Próxima semana") },
  ];
  const atalhosDeHora: Array<{ id: AtalhoDeHora; rotulo: string }> = [
    { id: "em_15_minutos", rotulo: t("Daqui 15min") },
    { id: "em_30_minutos", rotulo: t("Daqui 30min") },
    { id: "em_1_hora", rotulo: t("Daqui 1h") },
    { id: "amanha_as_9", rotulo: t("Amanhã às 9h") },
    { id: "proximo_dia_util_as_9", rotulo: t("Próximo dia útil às 9h") },
  ];
  // Atalho de hora mexe na data também: "daqui 1 hora" às 23:30 já é amanhã.
  const usarAtalhoDeHora = (id: AtalhoDeHora) => {
    const m = momentoDoAtalho(id);
    setData(m.data);
    setHora(m.hora);
  };

  async function salvar() {
    if (!texto.trim() && anexos.length === 0) return toast.error(t("Escreva a mensagem."));
    if (texto.trim() && anexos.length > 0 && indiceComLegenda(anexos) < 0) return toast.error(t("Áudio sai como mensagem de voz, sem texto. Apague o texto ou troque o anexo."));
    if (!data || !hora) return toast.error(t("Escolha a data e a hora."));
    if (recorrencia === "a_cada_n_dias" && !intervaloDias) return toast.error(t("Informe de quantos em quantos dias."));
    // `new Date("AAAA-MM-DDTHH:mm")` lê no fuso do navegador: é a hora que a pessoa viu na tela.
    // Série em andamento tem o início no passado: na edição, quem decide é o servidor (próxima ocorrência).
    const quando = new Date(`${data}T${hora}`);
    if ((!inicial || recorrencia === "nenhuma") && quando.getTime() <= Date.now()) return toast.error(t("Escolha um horário no futuro."));

    setSalvando(true);
    // O servidor calcula a primeira ocorrência a partir da hora de parede e do fuso: o cliente não manda `scheduled_at`.
    const corpo = {
      title: titulo.trim() || null,
      body: texto,
      recorrencia,
      intervalo_dias: recorrencia === "a_cada_n_dias" ? Number(intervaloDias) : null,
      inicio_local: `${data}T${hora}`,
      termino_local: temTermino && termino ? `${termino}T23:59` : null,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      se_desconectado: seDesconectado,
      midias: anexos,
    };
    try {
      if (inicial) {
        await apiClient.patch(`/api/v1/mensagens-agendadas/${inicial.id}`, corpo);
        toast.success(t("Agendamento atualizado."));
      } else {
        await apiClient.post("/api/v1/mensagens-agendadas", { ...corpo, conversation_id: conversationId });
        toast.success(t("Mensagem agendada."));
      }
      await onSalvo();
    } catch (err) {
      if (inicial && err instanceof ApiError && err.status === 409) {
        toast.error(t("Parte desta mensagem já foi enviada. Cancele o que falta e crie outra."));
        return;
      }
      toast.error(inicial ? t("Não consegui salvar a edição. Confira os campos.") : t("Não consegui criar o agendamento. Confira os campos."));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Label htmlFor="ag-titulo">{t("Título (opcional)")}</Label>
        <Input id="ag-titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder={t("Insira aqui o título")} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="ag-texto">{t("Mensagem")}</Label>
        <div>
          <BarraDeFormatacao
            campo={campoDoTexto}
            valor={texto}
            onChange={setTexto}
          />
          <Textarea
            ref={campoDoTexto}
            id="ag-texto"
            className="rounded-t-none"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => void atalhoDeTeclado(e, texto, setTexto)}
            placeholder={t("Insira sua mensagem")}
            rows={5}
          />
        </div>
        <input
          ref={campoDoArquivo}
          type="file"
          multiple
          className="hidden"
          accept={ARQUIVOS_ACEITOS}
          data-testid="ag-arquivo"
          onChange={(e) => void anexar(Array.from(e.target.files ?? []))}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => campoDoArquivo.current?.click()}
          disabled={enviandoArquivo || anexos.length >= MAX_ANEXOS}
          data-testid="ag-anexar"
        >
          <Paperclip size={16} className="mr-1" aria-hidden />
          {enviandoArquivo ? t("Enviando o arquivo…") : t("Anexar imagens ou arquivos")}
        </Button>
        {anexos.map((anexo, i) => (
          <div key={anexo.path} className="flex items-center gap-2 rounded-md border px-2 py-1 text-xs" data-testid="ag-anexo">
            <Paperclip size={14} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{anexo.nome ?? t("Anexo")}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-6"
              aria-label={`${t("Remover anexo")}: ${anexo.nome ?? i + 1}`}
              onClick={() => setAnexos((atuais) => atuais.filter((x) => x.path !== anexo.path))}
            >
              <X className="size-3.5" aria-hidden />
            </Button>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">
          {t("A formatação segue a do WhatsApp: *negrito*, _itálico_, ~tachado~. O WhatsApp não tem sublinhado.")}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="ag-data">{t("Data")}</Label>
          <Input id="ag-data" type="date" value={data} onChange={(e) => setData(e.target.value)} />
          <div className="flex flex-wrap gap-1" data-testid="atalhos-de-data">
            {atalhosDeData.map((a) => (
              <Button
                key={a.id}
                type="button"
                variant={data === dataDoAtalho(a.id) ? "secondary" : "outline"}
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setData(dataDoAtalho(a.id))}
              >
                {a.rotulo}
              </Button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="ag-hora">{t("Hora")}</Label>
          <Input id="ag-hora" type="time" value={hora} onChange={(e) => setHora(e.target.value)} />
          <div className="flex flex-wrap gap-1" data-testid="atalhos-de-hora">
            {atalhosDeHora.map((a) => (
              <Button
                key={a.id}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => usarAtalhoDeHora(a.id)}
              >
                {a.rotulo}
              </Button>
            ))}
          </div>
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="ag-recorrencia">{t("Recorrência")}</Label>
        <select
          id="ag-recorrencia"
          className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          value={recorrencia}
          onChange={(e) => setRecorrencia(e.target.value)}
        >
          <option value="nenhuma">{t("Nenhuma (envio único)")}</option>
          <option value="diaria">{t("Diária")}</option>
          <option value="semanal">{t("Semanal")}</option>
          <option value="quinzenal">{t("Quinzenal")}</option>
          <option value="mensal">{t("Mensal")}</option>
          <option value="trimestral">{t("Trimestral")}</option>
          <option value="semestral">{t("Semestral")}</option>
          <option value="anual">{t("Anual")}</option>
          <option value="a_cada_n_dias">{t("A cada N dias")}</option>
        </select>
      </div>
      {recorrencia === "a_cada_n_dias" && (
        <Input
          type="number"
          min={1}
          max={365}
          value={intervaloDias}
          onChange={(e) => setIntervaloDias(e.target.value)}
          placeholder={t("Insira de quantos em quantos dias")}
        />
      )}
      {recorrencia !== "nenhuma" && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={temTermino} onChange={(e) => setTemTermino(e.target.checked)} />
            {t("Definir data de término")}
          </label>
          {temTermino && <Input type="date" value={termino} onChange={(e) => setTermino(e.target.value)} />}
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor="ag-desconectado">{t("Se o WhatsApp estiver desconectado na hora")}</Label>
        <select
          id="ag-desconectado"
          className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          value={seDesconectado}
          onChange={(e) => setSeDesconectado(e.target.value === "cancelar" ? "cancelar" : "esperar")}
        >
          <option value="esperar">{t("Esperar reconectar e enviar")}</option>
          <option value="cancelar">
            {recorrencia !== "nenhuma" ? t("Pular este envio") : t("Cancelar este envio")}
          </option>
        </select>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancelar}>
          <X className="mr-1 size-4" aria-hidden /> {t("Cancelar")}
        </Button>
        <Button type="button" onClick={() => void salvar()} disabled={salvando || enviandoArquivo}>
          {salvando ? t("Salvando…") : inicial ? t("Salvar") : t("Criar")}
        </Button>
      </div>
    </div>
  );
}
