"use client";
/**
 * AS ETIQUETAS NO MENU DO BOTÃO DIREITO (docs/specs/caixa-de-entrada.md).
 *
 * Busca, marca, desmarca e cria etiqueta da CONVERSA sem abrir a conversa. A régua
 * do texto é a do editor da lateral (`lib/contacts/etiquetas`): o que casa com uma
 * etiqueta existente usa a existente, e só o que não casa oferece "Criar".
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { PontoDaEtiqueta } from "@/components/tags/PontoDaEtiqueta";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useContactTagVocabulary } from "@/hooks/contacts/useContactTagVocabulary";
import { useT } from "@/hooks/i18n/useT";
import { useConversationTagVocabulary, useUpdateConversationTags } from "@/hooks/inbox/useConversationTags";
import {
  chaveDeComparacaoDeEtiqueta,
  etiquetaParaGravar,
  etiquetasConhecidas,
  opcaoDeCriar,
} from "@/lib/contacts/etiquetas";
import { Check, Plus } from "@/lib/ui/icons";

/** O limite do editor de etiquetas da conversa (`ConversationTagsEditor`). */
const LIMITE_DE_ETIQUETAS = 20;

export function EtiquetasNoMenu({
  conversationId,
  orgId,
  marcadas,
  onMarcadas,
}: {
  conversationId: string;
  orgId: string | null;
  /** O que a tela mostra marcado; quem guarda é o menu (ver lá o motivo). */
  marcadas: readonly string[];
  onMarcadas: (tags: readonly string[]) => void;
}) {
  const t = useT();
  const mutation = useUpdateConversationTags();
  const daConversa = useConversationTagVocabulary(orgId);
  const doContato = useContactTagVocabulary(orgId);
  const [texto, setTexto] = useState("");
  const [iniciais] = useState(marcadas);
  const campo = useRef<HTMLInputElement>(null);
  // Aberto pelo teclado, o Radix põe o foco no submenu e prende o Tab: sem isto o
  // campo não seria alcançado. Aberto pelo mouse, o foco não é roubado.
  useEffect(() => {
    const timer = setTimeout(() => {
      const menu = campo.current?.closest('[role="menu"]');
      if (menu && menu === document.activeElement) campo.current?.focus();
    });
    return () => clearTimeout(timer);
  }, []);

  const conhecidas = etiquetasConhecidas({
    vocabulario: [...iniciais, ...(daConversa.data ?? [])],
    canonicalTags: doContato.data,
  }).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const opcoes = etiquetasConhecidas({ vocabulario: conhecidas, canonicalTags: marcadas });
  const chave = chaveDeComparacaoDeEtiqueta(texto);
  const visiveis = chave
    ? opcoes.filter((tag) => chaveDeComparacaoDeEtiqueta(tag).includes(chave))
    : opcoes;
  const nova = opcaoDeCriar({ conhecidas: opcoes, selecionadas: marcadas, digitado: texto });
  const carregando = daConversa.isLoading || doContato.isLoading;

  const gravar = (proximas: readonly string[]) => {
    const anteriores = marcadas;
    onMarcadas(proximas);
    mutation.mutate(
      { conversation_id: conversationId, tags: [...proximas] },
      { onError: () => onMarcadas(anteriores) },
    );
  };
  const cabeMaisUma = () => {
    if (marcadas.length < LIMITE_DE_ETIQUETAS) return true;
    toast.error(t("A conversa já tem 20 etiquetas."));
    return false;
  };
  const alternar = (tag: string) => {
    if (marcadas.includes(tag)) gravar(marcadas.filter((x) => x !== tag));
    else if (cabeMaisUma()) gravar([...marcadas, tag]);
  };
  const adicionarDigitada = () => {
    const tag = etiquetaParaGravar({ conhecidas: opcoes, selecionadas: marcadas, digitado: texto });
    if (!tag || !cabeMaisUma()) return;
    gravar([...marcadas, tag]);
    setTexto("");
  };

  return (
    <>
      <div className="px-1 pb-1">
        <Input
          ref={campo}
          value={texto}
          maxLength={40}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              adicionarDigitada();
              return;
            }
            if (e.key === "ArrowDown") {
              // O Radix ignora as setas que vêm de um campo de texto.
              e.preventDefault();
              e.stopPropagation();
              campo.current
                ?.closest('[role="menu"]')
                ?.querySelector<HTMLElement>('[role="menuitemcheckbox"], [role="menuitem"]')
                ?.focus();
              return;
            }
            // Letra é do campo, não do atalho de letra do menu; e a seta para a
            // esquerda fecharia o submenu em vez de andar no texto.
            if (e.key.length === 1 || ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
              e.stopPropagation();
            }
          }}
          placeholder={t("Buscar ou criar etiqueta")}
          aria-label={t("Buscar ou criar etiqueta")}
          data-testid="menu-lista-etiqueta-busca"
          className="h-8 text-xs"
        />
      </div>
      <div className="max-h-60 overflow-y-auto">
        {visiveis.map((tag) => (
          <DropdownMenuItem
            key={tag}
            role="menuitemcheckbox"
            aria-checked={marcadas.includes(tag)}
            data-testid={`menu-lista-etiqueta-${tag}`}
            onSelect={(e) => {
              // Fica aberto: marcar várias etiquetas é um gesto só.
              e.preventDefault();
              alternar(tag);
            }}
          >
            <span className="mr-2 inline-flex size-4 shrink-0 items-center justify-center">
              {marcadas.includes(tag) && <Check size={14} aria-hidden />}
            </span>
            <span className="inline-flex min-w-0 items-center gap-2">
              <PontoDaEtiqueta tag={tag} />
              <span className="truncate">{tag}</span>
            </span>
          </DropdownMenuItem>
        ))}
        {opcoes.length === 0 && !nova && (
          <p className="px-2 py-1.5 text-xs text-text-subtle">
            {carregando ? t("Carregando etiquetas…") : t("Nenhuma etiqueta criada ainda.")}
          </p>
        )}
        {nova && (
          <DropdownMenuItem
            data-testid="menu-lista-etiqueta-criar"
            onSelect={(e) => {
              e.preventDefault();
              adicionarDigitada();
            }}
          >
            <Plus size={14} className="mr-2 shrink-0" aria-hidden />
            <span className="truncate">
              {t("Criar")} «{nova}»
            </span>
          </DropdownMenuItem>
        )}
      </div>
    </>
  );
}
