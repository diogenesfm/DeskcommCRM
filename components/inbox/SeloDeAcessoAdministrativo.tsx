"use client";

/**
 * Permissão por canal (docs/specs/permissao-por-canal.md): o admin que abre uma
 * conversa de conexão PRIVADA sem ter sido convidado vê que o acesso dele fica
 * registrado na auditoria. Montado só para o admin: o detalhe da conversa traz
 * `acesso_administrativo: true` nesse caso, e para os outros nada é lido.
 */
import { Badge } from "@/components/ui/badge";
import { useT } from "@/hooks/i18n/useT";
import { useConversation } from "@/hooks/inbox/useConversation";

export function SeloDeAcessoAdministrativo({ conversationId }: { conversationId: string }) {
  const t = useT();
  const detalhe = useConversation(conversationId, true);
  const administrativo = (detalhe.data as { acesso_administrativo?: boolean } | undefined)?.acesso_administrativo === true;
  if (!administrativo) return null;
  return (
    <Badge
      variant="warning"
      className="h-4 shrink-0 px-1.5 text-[10px]"
      title={t("Conexão privada: você não foi convidado, e este acesso fica registrado na auditoria.")}
      data-testid="acesso-administrativo"
    >
      {t("Conexão privada · acesso registrado")}
    </Badge>
  );
}
