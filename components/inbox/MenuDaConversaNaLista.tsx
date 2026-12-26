"use client";
/**
 * O MENU DO BOTÃO DIREITO NA LISTA DE CONVERSAS (docs/specs/menu-do-botao-direito.md).
 *
 * Abre no ponto do clique direito (ou do toque longo) com, primeiro, as opções do
 * WhatsApp Web na ordem dele e, depois, as do "⋯" do cabeçalho que não dependem
 * de diálogo da conversa aberta. As que dependem (tarefa, reserva, convite, fila,
 * adiar, pausar, pessoal, exportar…) ficam em "Mais ações…", que abre a conversa
 * e o "⋯" dela: a regra de cada uma continua morando num lugar só.
 *
 * Não usa ContextMenu do Radix (não é dependência do projeto): é o mesmo
 * DropdownMenu do "⋯", ancorado num ponto invisível na posição do gesto.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { AcoesExtrasDaConversa } from "@/components/inbox/AcoesExtrasDaConversa";
import { TextoDoBloqueio } from "@/components/inbox/TextoDoBloqueio";
import { useBloqueioDoNumero } from "@/hooks/inbox/useBloqueioDoNumero";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuthOpcional } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { useArchiveConversation } from "@/hooks/inbox/useCloseConversation";
import { useConversationTagVocabulary, useUpdateConversationTags } from "@/hooks/inbox/useConversationTags";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { apiClient } from "@/lib/api/client";
import { ROLE_RANK } from "@/lib/auth/types";
import { capabilitiesOf, type ChannelProvider } from "@/lib/channels/capabilities";
import { estaSilenciada, type DuracaoDoSilencio } from "@/lib/inbox/conversa-do-usuario";
import {
  Archive,
  ArrowCounterClockwise,
  Bell,
  BellSlash,
  Broom,
  Check,
  DotsThree,
  EnvelopeSimple,
  PushPin,
  PushPinSlash,
  SignOut,
  Star,
  Tag,
  UserCircle,
  X,
} from "@/lib/ui/icons";

/** O limite do editor de etiquetas da conversa (`ConversationTagsEditor`). */
const LIMITE_DE_ETIQUETAS = 20;

type Confirmacao = "arquivar" | "limpar" | "sair-do-grupo" | "bloquear" | null;

export interface PontoDoMenu {
  x: number;
  y: number;
}

export function MenuDaConversaNaLista({
  conversation,
  ponto,
  estaAberta,
  onFechar,
  onFecharConversa,
  onMaisAcoes,
}: {
  conversation: ConversationWithContact;
  ponto: PontoDoMenu;
  /** Esta é a conversa aberta no painel? Só então "Fechar conversa" aparece. */
  estaAberta: boolean;
  /** O menu (e qualquer confirmação dele) terminou. */
  onFechar: () => void;
  onFecharConversa?: () => void;
  onMaisAcoes?: (id: string) => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const auth = useAuthOpcional();
  const papel = auth?.activeOrg?.role;
  const gerente = papel != null && ROLE_RANK[papel] >= ROLE_RANK.manager;
  const [menuAberto, setMenuAberto] = useState(true);
  const [confirmacao, setConfirmacao] = useState<Confirmacao>(null);
  // O Radix fecha o menu no MESMO clique que pede a confirmação, antes de o
  // estado acima ser relido: a referência diz que o componente deve ficar de pé.
  const confirmando = useRef(false);
  const pedirConfirmacao = (qual: Exclude<Confirmacao, null>) => {
    confirmando.current = true;
    setConfirmacao(qual);
    setMenuAberto(false);
  };

  const id = conversation.id;
  const recarregar = () => {
    void qc.invalidateQueries({ queryKey: ["conversations"] });
    void qc.invalidateQueries({ queryKey: ["conversation", id] });
  };
  const fecharTudo = () => {
    setMenuAberto(false);
    setConfirmacao(null);
    confirmando.current = false;
    onFechar();
  };

  const arquivar = useArchiveConversation();
  const bloqueio = useBloqueioDoNumero(id);
  const etiquetas = useUpdateConversationTags();
  const vocabulario = useConversationTagVocabulary(auth?.activeOrg?.orgId ?? null);

  const naoLida = useMutation({
    mutationFn: () => apiClient.post(`/api/v1/conversations/${id}/mark-unread`, {}),
    onSuccess: () => {
      if (estaAberta) onFecharConversa?.();
      recarregar();
    },
    onError: () => toast.error(t("Não consegui marcar como não lida.")),
  });
  const fixar = useMutation({
    mutationFn: (fixada: boolean) => apiClient.post(`/api/v1/conversations/${id}/fixar`, { fixada }),
    onSuccess: recarregar,
    onError: () => toast.error(t("Não consegui fixar a conversa.")),
  });
  const silenciar = useMutation({
    mutationFn: (duracao: DuracaoDoSilencio | null) =>
      apiClient.post(`/api/v1/conversations/${id}/silenciar`, { duracao }),
    onSuccess: recarregar,
    onError: () => toast.error(t("Não consegui silenciar a conversa.")),
  });
  const favoritar = useMutation({
    mutationFn: (favorita: boolean) => apiClient.post(`/api/v1/conversations/${id}/favorita`, { favorita }),
    onSuccess: recarregar,
    onError: () => toast.error(t("Não consegui salvar.")),
  });
  const limpar = useMutation({
    mutationFn: (desfazer: boolean) => apiClient.post(`/api/v1/conversations/${id}/limpar`, { desfazer }),
    onSuccess: (_r, desfazer) => {
      recarregar();
      void qc.invalidateQueries({ queryKey: ["messages", id] });
      toast.success(desfazer ? t("Mensagens restauradas.") : t("Conversa limpa no CRM."));
    },
    onError: () => toast.error(t("Não consegui limpar a conversa.")),
  });
  const sairDoGrupo = useMutation({
    mutationFn: () => apiClient.post(`/api/v1/conversations/${id}/sair-do-grupo`, {}),
    onSuccess: () => {
      recarregar();
      toast.success(t("Você saiu do grupo no WhatsApp."));
    },
    onError: () => toast.error(t("O WhatsApp não confirmou a saída do grupo. Tente de novo.")),
  });

  const fixada = Boolean(conversation.fixada_em);
  const silenciada = estaSilenciada(conversation.silenciada_ate);
  const favorita = Boolean(conversation.favorita);
  const arquivada = conversation.status === "archived";
  const encerrada = conversation.status === "closed" || conversation.status === "resolved" || arquivada;
  const limpa = Boolean((conversation.metadata as Record<string, unknown> | null)?.crm_limpa_em);
  const grupoDoWhatsapp = Boolean(conversation.is_group) && saiDeGrupo(conversation.channel_sessions?.provider);
  const tagsDaConversa = conversation.tags ?? [];
  const opcoesDeEtiqueta = [...new Set([...tagsDaConversa, ...(vocabulario.data ?? [])])].sort((a, b) =>
    a.localeCompare(b, "pt-BR"),
  );
  const contatoId = conversation.contacts?.id ?? null;

  const alternarEtiqueta = (tag: string) => {
    const tem = tagsDaConversa.includes(tag);
    if (!tem && tagsDaConversa.length >= LIMITE_DE_ETIQUETAS) {
      toast.error(t("A conversa já tem 20 etiquetas."));
      return;
    }
    etiquetas.mutate({
      conversation_id: id,
      tags: tem ? tagsDaConversa.filter((x) => x !== tag) : [...tagsDaConversa, tag],
    });
  };

  return (
    <>
      <DropdownMenu
        open={menuAberto}
        modal={false}
        onOpenChange={(aberto) => {
          if (aberto) return;
          setMenuAberto(false);
          // Fechado para confirmar: o componente fica de pé até a confirmação acabar.
          if (!confirmando.current) onFechar();
        }}
      >
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden
            className="pointer-events-none fixed size-0"
            style={{ left: ponto.x, top: ponto.y }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-64"
          data-testid="menu-da-conversa-na-lista"
          aria-label={t("Ações da conversa")}
        >
          {/* ─── AS OPÇÕES DO WHATSAPP, NA ORDEM DELE ─── */}
          {!arquivada && (
            <DropdownMenuItem
              data-testid="menu-lista-arquivar"
              onSelect={() => pedirConfirmacao("arquivar")}
            >
              <Archive size={16} aria-hidden className="mr-2" />
              {t("Arquivar conversa")}
            </DropdownMenuItem>
          )}
          {silenciada ? (
            <DropdownMenuItem data-testid="menu-lista-reativar" onSelect={() => silenciar.mutate(null)}>
              <Bell size={16} aria-hidden className="mr-2" />
              {t("Reativar notificações")}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger data-testid="menu-lista-silenciar">
                <BellSlash size={16} aria-hidden className="mr-2" />
                {t("Silenciar notificações")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem data-testid="silenciar-8h" onSelect={() => silenciar.mutate("8h")}>
                  {t("8 horas")}
                </DropdownMenuItem>
                <DropdownMenuItem data-testid="silenciar-1semana" onSelect={() => silenciar.mutate("1semana")}>
                  {t("1 semana")}
                </DropdownMenuItem>
                <DropdownMenuItem data-testid="silenciar-sempre" onSelect={() => silenciar.mutate("sempre")}>
                  {t("Sempre")}
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuItem data-testid="menu-lista-fixar" onSelect={() => fixar.mutate(!fixada)}>
            {fixada ? (
              <PushPinSlash size={16} aria-hidden className="mr-2" />
            ) : (
              <PushPin size={16} aria-hidden className="mr-2" />
            )}
            {fixada ? t("Desafixar conversa") : t("Fixar no topo")}
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="menu-lista-nao-lida" onSelect={() => naoLida.mutate()}>
            <EnvelopeSimple size={16} aria-hidden className="mr-2" />
            {t("Marcar como não lida")}
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="menu-lista-favorita" onSelect={() => favoritar.mutate(!favorita)}>
            <Star size={16} weight={favorita ? "fill" : "regular"} aria-hidden className="mr-2" />
            {favorita ? t("Remover dos favoritos") : t("Adicionar aos favoritos")}
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-testid="menu-lista-etiquetas">
              <Tag size={16} aria-hidden className="mr-2" />
              {t("Adicionar à lista")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
              {opcoesDeEtiqueta.length === 0 && (
                <DropdownMenuItem disabled>{t("Nenhuma etiqueta criada ainda.")}</DropdownMenuItem>
              )}
              {opcoesDeEtiqueta.map((tag) => (
                <DropdownMenuItem
                  key={tag}
                  data-testid={`menu-lista-etiqueta-${tag}`}
                  onSelect={(e) => {
                    // Fica aberto: marcar várias etiquetas é um gesto só.
                    e.preventDefault();
                    alternarEtiqueta(tag);
                  }}
                >
                  <span className="mr-2 inline-flex size-4 items-center justify-center">
                    {tagsDaConversa.includes(tag) && <Check size={14} aria-hidden />}
                  </span>
                  {tag}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {estaAberta && onFecharConversa && (
            <DropdownMenuItem data-testid="menu-lista-fechar" onSelect={() => onFecharConversa()}>
              <X size={16} aria-hidden className="mr-2" />
              {t("Fechar conversa")}
            </DropdownMenuItem>
          )}
          {gerente && !limpa && (
            <DropdownMenuItem
              data-testid="menu-lista-limpar"
              title={t("Oculta no CRM as mensagens recebidas desta conversa, para toda a equipe. Nada é apagado no WhatsApp.")}
              onSelect={() => pedirConfirmacao("limpar")}
            >
              <Broom size={16} aria-hidden className="mr-2" />
              {t("Limpar conversa")}
            </DropdownMenuItem>
          )}
          {gerente && limpa && (
            <DropdownMenuItem data-testid="menu-lista-desfazer-limpeza" onSelect={() => limpar.mutate(true)}>
              <ArrowCounterClockwise size={16} aria-hidden className="mr-2" />
              {t("Desfazer limpeza")}
            </DropdownMenuItem>
          )}
          {gerente && grupoDoWhatsapp && (
            <DropdownMenuItem
              data-testid="menu-lista-sair-do-grupo"
              className="text-destructive focus:text-destructive"
              onSelect={() => pedirConfirmacao("sair-do-grupo")}
            >
              <SignOut size={16} aria-hidden className="mr-2" />
              {t("Sair do grupo")}
            </DropdownMenuItem>
          )}

          {/* ─── AS DO "⋯" ─── */}
          <DropdownMenuSeparator />
          {contatoId && (
            <DropdownMenuItem asChild>
              <Link
                href={`/app/contacts/${contatoId}`}
                className="flex w-full items-center gap-2"
                data-testid="menu-lista-ver-contato"
              >
                <UserCircle size={16} aria-hidden />
                {t("Ver contato")}
              </Link>
            </DropdownMenuItem>
          )}
          <AcoesExtrasDaConversa
            conversation={conversation}
            podeMarcarGestao={gerente}
            semNaoLidaEFixar
            onPedirBloqueio={() => pedirConfirmacao("bloquear")}
          />
          {onMaisAcoes && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-testid="menu-lista-mais-acoes"
                title={t("Abre a conversa com o menu ⋯ dela: tarefa, reserva, convite, fila, adiar, exportar e o resto.")}
                onSelect={() => onMaisAcoes(id)}
              >
                <DotsThree size={16} weight="bold" aria-hidden className="mr-2" />
                {t("Mais ações…")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmacao !== null} onOpenChange={(aberto) => !aberto && fecharTudo()}>
        <AlertDialogContent data-testid={`confirmar-${confirmacao ?? "nada"}`}>
          {confirmacao === "arquivar" && (
            <AlertDialogHeader>
              <AlertDialogTitle>{t("Arquivar esta conversa?")}</AlertDialogTitle>
              {!encerrada && (
                <AlertDialogDescription>
                  {t(
                    "Arquivar encerra este atendimento e guarda a conversa no histórico. Se o cliente escrever de novo, ela volta.",
                  )}
                </AlertDialogDescription>
              )}
            </AlertDialogHeader>
          )}
          {confirmacao === "bloquear" && <TextoDoBloqueio />}
          {confirmacao === "limpar" && (
            <AlertDialogHeader>
              <AlertDialogTitle>{t("Limpar esta conversa?")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t(
                  "As mensagens recebidas somem do CRM para toda a equipe. Nada é apagado no WhatsApp nem no banco, e dá para desfazer pelo mesmo menu.",
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
          )}
          {confirmacao === "sair-do-grupo" && (
            <AlertDialogHeader>
              <AlertDialogTitle>{t("Sair deste grupo no WhatsApp?")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t(
                  "O número da empresa sai de verdade do grupo, como no celular, e deixa de receber as mensagens dele. O histórico fica no CRM. Para voltar, alguém do grupo precisa adicionar o número de novo.",
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="confirmar-acao-do-menu"
              onClick={() => {
                if (confirmacao === "arquivar") {
                  arquivar.mutate({ conversation_id: id, expected_revision: conversation.service_revision });
                } else if (confirmacao === "limpar") {
                  limpar.mutate(false);
                } else if (confirmacao === "sair-do-grupo") {
                  sairDoGrupo.mutate();
                } else if (confirmacao === "bloquear") {
                  bloqueio.mutate(true);
                }
              }}
            >
              {confirmacao === "arquivar"
                ? t("Arquivar")
                : confirmacao === "limpar"
                  ? t("Limpar conversa")
                  : confirmacao === "bloquear"
                    ? t("Bloquear número")
                    : t("Sair do grupo")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * O canal sai de grupo de verdade? Pergunta a CAPACIDADE (grupos completos), nunca
 * o nome do provedor. Provedor desconhecido não oferece o item.
 */
function saiDeGrupo(provider: string | null | undefined): boolean {
  if (!provider) return false;
  try {
    return capabilitiesOf(provider as ChannelProvider).groups === "full";
  } catch {
    return false;
  }
}
