"use client";

/**
 * Faixa do topo para a tela em "Só vê" na grade de permissões
 * (docs/specs/permissoes-por-cargo.md). A pessoa consulta à vontade; salvar,
 * criar ou apagar é recusado pela porta central com a mesma frase. A faixa
 * avisa antes da tentativa, em qualquer tela da grade, sem mexer em cada uma.
 */
import { CircleAlert } from "lucide-react";
import { usePathname } from "next/navigation";

import { usePermissao } from "@/hooks/auth/usePermissao";
import { useT } from "@/hooks/i18n/useT";
import { recursoDaRota } from "@/lib/permissoes/rotas";

export function AvisoSomenteLeitura() {
  const t = useT();
  const caminho = usePathname() ?? "";
  const alvo = recursoDaRota(caminho);
  // Sem dono na grade (ou tela pessoal): o id vazio dá "gerenciar" e a faixa some.
  const nivel = usePermissao(alvo && !alvo.compartilhada ? alvo.recurso.id : "");
  if (nivel !== "ver") return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-sky-300 bg-sky-50/95 px-4 py-2 text-sm text-sky-950 backdrop-blur dark:border-sky-800/60 dark:bg-sky-950/80 dark:text-sky-50"
    >
      <CircleAlert aria-hidden className="size-4 shrink-0" />
      <span>{t("Você só pode ver este recurso.")}</span>
    </div>
  );
}
