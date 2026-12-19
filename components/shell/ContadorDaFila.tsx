"use client";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { useConversationCounts } from "@/hooks/inbox/useConversationCounts";
import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";

/**
 * O número vermelho ao lado de "Inbox" no menu: o TOTAL DE MENSAGENS NÃO LIDAS.
 *
 * Pedido do dono (18/12/2026). Antes contava conversas na Fila, e ninguém
 * reconhecia o número: 151 não era nem o de mensagens nem o de conversas por
 * ler. Quem espera resposta tem o próprio número, na aba Fila. Reusa a MESMA
 * contagem das abas (sem filtros, a chave do React Query é a mesma). A dica
 * separa individuais e grupos, que são quase todo o volume.
 */
export function ContadorDaFila({ compacto }: { compacto: boolean }) {
  const t = useT();
  const { activeOrg } = useAuth();
  const { data } = useConversationCounts(activeOrg?.orgId ?? null);
  const { total, grupos } = data?.mensagens_nao_lidas ?? { total: 0, grupos: 0 };
  if (!total) return null;
  const n = (valor: number) => valor.toLocaleString("pt-BR");
  const rotulo =
    total === 1
      ? t("1 mensagem não lida")
      : `${n(total)} ${t("mensagens não lidas")} (${n(total - grupos)} ${t("em conversas")}, ${n(grupos)} ${t("em grupos")})`;
  return (
    <span
      data-testid="contador-da-fila"
      aria-label={rotulo}
      title={rotulo}
      className={cn(
        "rounded-full bg-red-600 text-[10px] font-semibold leading-none text-white tabular-nums",
        compacto ? "absolute top-1 right-1 h-2 w-2" : "ml-auto px-1.5 py-0.5",
      )}
    >
      {compacto ? null : n(total)}
    </span>
  );
}
