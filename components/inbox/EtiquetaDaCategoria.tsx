"use client";
/**
 * A etiqueta colorida da categoria do contato (docs/specs/categorias-de-contato.md),
 * ao lado do nome na lista e no cabeçalho da conversa. Cliente não tem etiqueta:
 * é o padrão, e a ausência é a informação.
 *
 * A cor vem da empresa (Configurações › Sua empresa) por variável CSS — o mesmo
 * recurso do nome colorido do remetente no grupo (`MessageBubble`).
 */
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, type CSSProperties } from "react";

import { Badge } from "@/components/ui/badge";
import { useT } from "@/hooks/i18n/useT";
import { useCoresDasCategorias, type CoresDasCategorias } from "@/hooks/inbox/useCoresDasCategorias";
import { CORES_PADRAO, ROTULO_DA_CATEGORIA, ehCategoria } from "@/lib/contacts/categorias";

type Props = { categoria: string | null | undefined };

/** Fora de um QueryClient (testes de componente isolado), as cores padrão. */
export function EtiquetaDaCategoria({ categoria }: Props) {
  const temCliente = useContext(QueryClientContext) != null;
  if (!ehCategoria(categoria) || categoria === "cliente") return null;
  return temCliente ? <ComCoresDaEmpresa categoria={categoria} /> : <Desenho categoria={categoria} cores={CORES_PADRAO} />;
}

function ComCoresDaEmpresa({ categoria }: Props) {
  const cores = useCoresDasCategorias();
  return <Desenho categoria={categoria} cores={cores} />;
}

function Desenho({ categoria, cores }: Props & { cores: CoresDasCategorias }) {
  const t = useT();
  if (!ehCategoria(categoria) || categoria === "cliente") return null;
  return (
    <Badge
      variant="outline"
      data-testid="etiqueta-da-categoria"
      data-categoria={categoria}
      className="h-4 shrink-0 border-[color:var(--cor-categoria)] px-1.5 text-[10px] font-medium text-[color:var(--cor-categoria)]"
      style={{ "--cor-categoria": cores[categoria] } as CSSProperties}
    >
      {t(ROTULO_DA_CATEGORIA[categoria])}
    </Badge>
  );
}
