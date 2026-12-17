"use client";

import type { CSSProperties } from "react";

import { Badge } from "@/components/ui/badge";
import type { ChannelSummary } from "@/hooks/inbox/useConversationsRealtime";
import { aparenciaDoCanal } from "@/lib/channels/aparencia";
import { cn } from "@/lib/utils";

/**
 * O NOME DO CANAL na lista e no cabeçalho (#2383), agora na cor do canal
 * (docs/specs/cor-e-logo-do-canal.md).
 *
 * Com cor: o selo é preenchido nela, e o texto é preto ou branco, o que a régua
 * de contraste escolher (`frenteSobreACor`, piso 4,5). Sem cor: o selo de antes,
 * contornado e discreto. A cor passa por `aparenciaDoCanal` — o que não for
 * `#RRGGBB` nunca vira CSS.
 */
export function SeloDoCanal({
  canal,
  rotulo,
  title,
  className,
  testId = "selo-do-canal",
}: {
  canal: ChannelSummary | null | undefined;
  rotulo: string;
  title: string;
  className?: string;
  testId?: string;
}) {
  const { cor, frente } = aparenciaDoCanal(canal);
  const estilo = cor && frente ? ({ "--cor-canal": cor, "--frente-canal": frente } as CSSProperties) : undefined;
  return (
    <Badge
      variant="outline"
      className={cn(
        "h-4 min-w-0 max-w-[9rem] truncate px-1.5 text-[10px]",
        cor ? "border-transparent bg-[color:var(--cor-canal)] text-[color:var(--frente-canal)]" : undefined,
        className,
      )}
      style={estilo}
      title={title}
      data-testid={testId}
    >
      <span className="truncate">{rotulo}</span>
    </Badge>
  );
}
