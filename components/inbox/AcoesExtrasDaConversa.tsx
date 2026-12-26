"use client";
/**
 * Ações da conversa acrescentadas nas melhorias de dez/2026, para o menu "Mais
 * ações" do cabeçalho: marcar como não lida, fixar no topo, marcar o grupo como
 * grupo de gestão e "Assinar como…" (um item por nome cadastrado). E o selo que mostra, no
 * cabeçalho, que a troca de nome está valendo.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useBloqueioDoNumero } from "@/hooks/inbox/useBloqueioDoNumero";
import { useAssinaturaTemporaria } from "@/hooks/inbox/useAssinaturaTemporaria";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { Categoria } from "@/lib/contacts/categorias";
import { opcoesDeCategoria } from "@/lib/contacts/opcoes-de-categoria";
import { EnvelopeSimple, LockOpen, Prohibit, PushPin, PushPinSlash, Signature, Tag, UsersThree, X } from "@/lib/ui/icons";

interface ConversaDoMenu {
  id: string;
  is_group?: boolean | null;
  fixada_em?: string | null;
  grupo_de_gestao?: boolean | null;
  /** Categoria do contato copiada na conversa (migration 9631). */
  categoria_do_contato?: string | null;
  contacts?: { is_blocked?: boolean | null; blocked_reason?: string | null } | null;
}

/** "15 min", "1h", "12h": a duração da troca no rótulo do menu. */
export function duracaoLegivel(minutos: number): string {
  return minutos < 60 ? `${minutos} min` : `${Math.round(minutos / 60)}h`;
}

/** A lista do menu; resposta de uma versão anterior da API traz só `nome_alternativo`. */
function nomesDoMenu(estado: { nomes_alternativos?: string[]; nome_alternativo: string | null }): string[] {
  if (estado.nomes_alternativos && estado.nomes_alternativos.length > 0) return estado.nomes_alternativos;
  return estado.nome_alternativo ? [estado.nome_alternativo] : [];
}

function hora(iso: string) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function AcoesExtrasDaConversa({
  conversation,
  podeMarcarGestao,
  onMarcadaComoNaoLida,
  semNaoLidaEFixar = false,
  onPedirBloqueio,
}: {
  conversation: ConversaDoMenu;
  /** Gerente para cima: a rota recusa os demais, então o item nem aparece. */
  podeMarcarGestao: boolean;
  /** Quem marca como não lida sai da conversa: aberta, ela seria lida de novo. */
  onMarcadaComoNaoLida?: () => void;
  /** No menu do botão direito esses dois já vêm no bloco do WhatsApp. */
  semNaoLidaEFixar?: boolean;
  /** Quem abre o menu mostra a confirmação: o menu fecha no mesmo clique. */
  onPedirBloqueio?: () => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const recarregarListas = () => qc.invalidateQueries({ queryKey: ["conversations"] });
  const { estado, ligar } = useAssinaturaTemporaria(conversation.id);

  const naoLida = useMutation({
    mutationFn: () => apiClient.post(`/api/v1/conversations/${conversation.id}/mark-unread`, {}),
    onSuccess: () => {
      onMarcadaComoNaoLida?.();
      void recarregarListas();
    },
    onError: () => toast.error(t("Não consegui marcar como não lida.")),
  });
  const fixar = useMutation({
    mutationFn: (fixada: boolean) => apiClient.post(`/api/v1/conversations/${conversation.id}/fixar`, { fixada }),
    onSuccess: () => void recarregarListas(),
    onError: () => toast.error(t("Não consegui fixar a conversa.")),
  });
  const gestao = useMutation({
    mutationFn: (valor: boolean) =>
      apiClient.post(`/api/v1/conversations/${conversation.id}/grupo-de-gestao`, { gestao: valor }),
    onSuccess: () => void recarregarListas(),
    onError: () => toast.error(t("Não consegui salvar.")),
  });

  // Categoria do contato (docs/specs/categorias-de-contato.md): qualquer
  // atendente marca. A conversa muda de aba — por isso recarrega as contagens.
  const categoria = useMutation({
    mutationFn: (nova: Categoria) =>
      apiClient.post(`/api/v1/conversations/${conversation.id}/categoria`, { categoria: nova }),
    onSuccess: () => {
      void recarregarListas();
      void qc.invalidateQueries({ queryKey: ["conversation-counts"] });
    },
    onError: () => toast.error(t("Não consegui mudar a categoria do contato.")),
  });

  const bloqueio = useBloqueioDoNumero(conversation.id);
  const bloqueado = Boolean(conversation.contacts?.is_blocked);
  // Quem pediu para não receber (PARAR) só volta pela ficha, com o administrador.
  const bloqueadoPelaEquipe = bloqueado && conversation.contacts?.blocked_reason === "manual";

  // Bloqueado e no Spam: a categoria só muda depois de desbloquear (migration 9650).
  const semCategoria = bloqueadoPelaEquipe || (bloqueado && conversation.categoria_do_contato === "spam");

  const fixada = Boolean(conversation.fixada_em);
  const ehGestao = Boolean(conversation.grupo_de_gestao);
  const assinatura = estado.data;

  return (
    <>
      <DropdownMenuSeparator />
      {!semNaoLidaEFixar && (
        <>
      <DropdownMenuItem data-testid="acao-marcar-nao-lida" onSelect={() => naoLida.mutate()}>
        <EnvelopeSimple size={16} aria-hidden className="mr-2" />
        {t("Marcar como não lida")}
      </DropdownMenuItem>
      <DropdownMenuItem data-testid="acao-fixar" onSelect={() => fixar.mutate(!fixada)}>
        {fixada ? (
          <PushPinSlash size={16} aria-hidden className="mr-2" />
        ) : (
          <PushPin size={16} aria-hidden className="mr-2" />
        )}
        {fixada ? t("Desafixar conversa") : t("Fixar no topo")}
      </DropdownMenuItem>
        </>
      )}
      {conversation.is_group && podeMarcarGestao && (
        <DropdownMenuItem data-testid="acao-grupo-de-gestao" onSelect={() => gestao.mutate(!ehGestao)}>
          <UsersThree size={16} aria-hidden className="mr-2" />
          {ehGestao ? t("Deixar de ser grupo de gestão") : t("Marcar como grupo de gestão")}
        </DropdownMenuItem>
      )}
      {!conversation.is_group && !semCategoria && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-[11px] font-medium text-text-muted">
            {t("Categoria do contato")}
          </DropdownMenuLabel>
          {opcoesDeCategoria(conversation.categoria_do_contato).map((opcao) => (
            <DropdownMenuItem
              key={opcao.categoria}
              data-testid={`acao-categoria-${opcao.categoria}`}
              onSelect={() => categoria.mutate(opcao.categoria)}
            >
              <Tag size={16} aria-hidden className="mr-2" />
              {t(opcao.rotulo)}
            </DropdownMenuItem>
          ))}
        </>
      )}
      {!conversation.is_group && conversation.contacts && (
        <>
          {bloqueadoPelaEquipe && (
            <DropdownMenuItem data-testid="acao-desbloquear-numero" onSelect={() => bloqueio.mutate(false)}>
              <LockOpen size={16} aria-hidden className="mr-2" />
              {t("Desbloquear número")}
            </DropdownMenuItem>
          )}
          {!bloqueado && onPedirBloqueio && (
            <DropdownMenuItem
              data-testid="acao-bloquear-numero"
              className="text-destructive focus:text-destructive"
              onSelect={onPedirBloqueio}
            >
              <Prohibit size={16} aria-hidden className="mr-2" />
              {t("Bloquear número")}
            </DropdownMenuItem>
          )}
        </>
      )}
      {assinatura?.disponivel &&
        !assinatura.ativa &&
        nomesDoMenu(assinatura).map((nome) => (
          <DropdownMenuItem
            key={nome}
            data-testid="acao-assinar-como"
            title={t("Pelo tempo indicado, as suas mensagens nesta conversa saem com este nome. Depois volta ao seu.")}
            onSelect={() =>
              ligar.mutate(nome, {
                onError: () => toast.error(t("Não consegui trocar o nome.")),
              })
            }
          >
            <Signature size={16} aria-hidden className="mr-2" />
            {`${t("Assinar como")} ${nome} (${duracaoLegivel(assinatura.duracao_min ?? 60)})`}
          </DropdownMenuItem>
        ))}
    </>
  );
}

/** O selo "Assinando como … até HH:mm", com o botão de voltar ao nome padrão. */
export function SeloDaAssinaturaTemporaria({ conversationId }: { conversationId: string }) {
  const t = useT();
  const { estado, desligar } = useAssinaturaTemporaria(conversationId);
  const ativa = estado.data?.ativa;
  if (!ativa) return null;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-accent/50 bg-accent-soft px-2 py-0.5 text-[11px]"
      data-testid="selo-assinatura-temporaria"
      title={
        estado.data?.assinatura_ligada
          ? t("Suas mensagens nesta conversa saem assinadas com este nome.")
          : t("A assinatura dos atendentes está desligada em Configurações › Atendimento: o nome não aparece para o cliente.")
      }
    >
      <Signature size={12} aria-hidden />
      {`${t("Assinando como")} ${ativa.nome} ${t("até")} ${hora(ativa.expira_em)}`}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-4"
        aria-label={t("Voltar ao meu nome")}
        title={t("Voltar ao meu nome")}
        onClick={() => desligar.mutate()}
      >
        <X size={10} aria-hidden />
      </Button>
    </span>
  );
}
