"use client";
/**
 * Ações da conversa acrescentadas nas melhorias de dez/2026, para o menu "Mais
 * ações" do cabeçalho: marcar como não lida, fixar no topo, marcar o grupo como
 * grupo de gestão e "Assinar como…" por 1 hora. E o selo que mostra, no
 * cabeçalho, que a troca de nome está valendo.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useAssinaturaTemporaria } from "@/hooks/inbox/useAssinaturaTemporaria";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { EnvelopeSimple, PushPin, PushPinSlash, Signature, UsersThree, X } from "@/lib/ui/icons";

interface ConversaDoMenu {
  id: string;
  is_group?: boolean | null;
  fixada_em?: string | null;
  grupo_de_gestao?: boolean | null;
}

function hora(iso: string) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function AcoesExtrasDaConversa({
  conversation,
  podeMarcarGestao,
  onMarcadaComoNaoLida,
}: {
  conversation: ConversaDoMenu;
  /** Gerente para cima: a rota recusa os demais, então o item nem aparece. */
  podeMarcarGestao: boolean;
  /** Quem marca como não lida sai da conversa: aberta, ela seria lida de novo. */
  onMarcadaComoNaoLida?: () => void;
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

  const fixada = Boolean(conversation.fixada_em);
  const ehGestao = Boolean(conversation.grupo_de_gestao);
  const assinatura = estado.data;

  return (
    <>
      <DropdownMenuSeparator />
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
      {conversation.is_group && podeMarcarGestao && (
        <DropdownMenuItem data-testid="acao-grupo-de-gestao" onSelect={() => gestao.mutate(!ehGestao)}>
          <UsersThree size={16} aria-hidden className="mr-2" />
          {ehGestao ? t("Deixar de ser grupo de gestão") : t("Marcar como grupo de gestão")}
        </DropdownMenuItem>
      )}
      {assinatura?.disponivel && !assinatura.ativa && (
        <DropdownMenuItem
          data-testid="acao-assinar-como"
          title={t("Por 1 hora, as suas mensagens nesta conversa saem com este nome. Depois volta ao seu.")}
          onSelect={() =>
            ligar.mutate(undefined, {
              onError: () => toast.error(t("Não consegui trocar o nome.")),
            })
          }
        >
          <Signature size={16} aria-hidden className="mr-2" />
          {`${t("Assinar como")} ${assinatura.nome_alternativo ?? ""} (1h)`}
        </DropdownMenuItem>
      )}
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
