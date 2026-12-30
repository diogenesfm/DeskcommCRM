"use client";
/**
 * Barra de formatação de um campo de texto que vira mensagem de WhatsApp:
 * negrito, itálico, tachado, monoespaçado, lista numerada, lista com
 * marcadores, citação e emoji. As marcas vão no próprio texto (`*negrito*`),
 * que é como o WhatsApp formata; a régua mora em `lib/inbox/formatacao-whatsapp`.
 *
 * Sem sublinhado: o WhatsApp não tem, e a marca chegaria crua ao cliente.
 *
 * Atalhos de teclado no campo: Ctrl/Cmd+B negrito, Ctrl/Cmd+I itálico, e a lista
 * que continua sozinha ao quebrar a linha — use `atalhoDeTeclado` no `onKeyDown`
 * do campo.
 */
import type { KeyboardEvent, ReactNode, RefObject } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import {
  alternarLinhas,
  alternarMarca,
  inserirNoCursor,
  type MarcaDeTrecho,
  type TextoComSelecao,
  type TipoDeLinha,
} from "@/lib/inbox/formatacao-whatsapp";
import { continuarLista } from "@/lib/inbox/lista-automatica";
import { Code, ListBullets, ListNumbers, Quotes, TextB, TextItalic, TextStrikethrough } from "@/lib/ui/icons";

import { EmojiButton } from "./EmojiButton";

interface Props {
  campo: RefObject<HTMLTextAreaElement | null>;
  valor: string;
  onChange: (valor: string) => void;
  disabled?: boolean;
  /** Botões a mais no fim da barra (ex.: anexar arquivo no agendamento). */
  extra?: ReactNode;
}

function lerSelecao(el: HTMLTextAreaElement | null, valor: string): TextoComSelecao {
  if (!el) return { texto: valor, inicio: valor.length, fim: valor.length };
  return { texto: valor, inicio: el.selectionStart ?? valor.length, fim: el.selectionEnd ?? valor.length };
}

/** Escreve o resultado e devolve o foco e a seleção ao campo depois do render. */
function aplicar(el: HTMLTextAreaElement | null, r: TextoComSelecao, onChange: (v: string) => void) {
  onChange(r.texto);
  requestAnimationFrame(() => {
    if (!el) return;
    el.focus();
    el.setSelectionRange(r.inicio, r.fim);
    // Escrever por código não rola o campo: sem isto, a linha nova nasce escondida.
    if (r.fim === r.texto.length) el.scrollTop = el.scrollHeight;
  });
}

/**
 * Quebra de linha dentro de uma lista ("1. ", "- "): abre o próximo item. Quem
 * chama decide SE a tecla quebra linha (na conversa, Enter envia). Devolve true
 * quando tratou; false deixa o navegador quebrar a linha.
 */
export function quebraDeLista(
  e: KeyboardEvent<HTMLTextAreaElement>,
  valor: string,
  onChange: (v: string) => void,
): boolean {
  // Enter durante a composição (acento, teclado de sugestão) confirma a palavra.
  if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return false;
  const r = continuarLista(lerSelecao(e.currentTarget, valor));
  if (!r) return false;
  e.preventDefault();
  aplicar(e.currentTarget, r, onChange);
  return true;
}

/** Ctrl/Cmd+B, Ctrl/Cmd+I e a lista automática no campo. Devolve true quando tratou a tecla. */
export function atalhoDeTeclado(
  e: KeyboardEvent<HTMLTextAreaElement>,
  valor: string,
  onChange: (v: string) => void,
): boolean {
  if (e.key === "Enter") return quebraDeLista(e, valor, onChange);
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return false;
  const tecla = e.key.toLowerCase();
  const marca: MarcaDeTrecho | null = tecla === "b" ? "*" : tecla === "i" ? "_" : null;
  if (!marca) return false;
  e.preventDefault();
  aplicar(e.currentTarget, alternarMarca(lerSelecao(e.currentTarget, valor), marca), onChange);
  return true;
}

export function BarraDeFormatacao({ campo, valor, onChange, disabled, extra }: Props) {
  const t = useT();

  const trecho = (marca: MarcaDeTrecho) => () =>
    aplicar(campo.current, alternarMarca(lerSelecao(campo.current, valor), marca), onChange);
  const linhas = (tipo: TipoDeLinha) => () =>
    aplicar(campo.current, alternarLinhas(lerSelecao(campo.current, valor), tipo), onChange);

  const botoes = [
    { rotulo: t("Negrito (Ctrl+B)"), Icone: TextB, acao: trecho("*"), id: "negrito" },
    { rotulo: t("Itálico (Ctrl+I)"), Icone: TextItalic, acao: trecho("_"), id: "italico" },
    { rotulo: t("Tachado"), Icone: TextStrikethrough, acao: trecho("~"), id: "tachado" },
    { rotulo: t("Monoespaçado"), Icone: Code, acao: trecho("```"), id: "mono" },
    { rotulo: t("Lista numerada"), Icone: ListNumbers, acao: linhas("numerada"), id: "numerada" },
    { rotulo: t("Lista com marcadores"), Icone: ListBullets, acao: linhas("marcadores"), id: "marcadores" },
    { rotulo: t("Citação"), Icone: Quotes, acao: linhas("citacao"), id: "citacao" },
  ];

  return (
    <div
      role="toolbar"
      aria-label={t("Formatação da mensagem")}
      className="flex flex-wrap items-center gap-0.5 rounded-t-md border border-b-0 bg-muted/40 px-1 py-0.5"
      data-testid="barra-de-formatacao"
    >
      {botoes.map(({ rotulo, Icone, acao, id }) => (
        <Button
          key={id}
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={rotulo}
          title={rotulo}
          disabled={disabled}
          // Sem isto o clique tira o foco do campo e a seleção se perde antes da ação.
          onMouseDown={(e) => e.preventDefault()}
          onClick={acao}
          data-testid={`formatar-${id}`}
        >
          <Icone size={16} weight="regular" aria-hidden />
        </Button>
      ))}
      <span className="mx-1 h-5 w-px bg-border" aria-hidden />
      <EmojiButton
        disabled={disabled}
        onPick={(emoji) => aplicar(campo.current, inserirNoCursor(lerSelecao(campo.current, valor), emoji), onChange)}
      />
      {extra}
    </div>
  );
}
