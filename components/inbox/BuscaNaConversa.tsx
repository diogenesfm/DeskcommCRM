"use client";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { useBuscaEmMensagens } from "@/hooks/inbox/useBuscaEmMensagens";
import { useMensagensFavoritas } from "@/hooks/inbox/useMensagensFavoritas";
import { ROTULO_DO_TIPO } from "@/lib/messaging/previa-da-mensagem";
import { CaretDown, CaretUp, MagnifyingGlass, Star, X } from "@/lib/ui/icons";

import { LinhaDaMensagemEncontrada } from "./MensagensEncontradas";

/**
 * A busca dentro da conversa: procura no histórico inteiro (não só no que já
 * carregou), mostra a prévia de cada resultado e leva até a mensagem. A ordem é
 * a do servidor, da mais nova para a mais antiga: a seta para cima vai para trás
 * no tempo, como a conversa.
 */
export function BuscaNaConversa({
  conversaId,
  nomeDoContato,
  termo,
  mensagemAtual,
  onTermo,
  onIr,
  onFechar,
}: {
  conversaId: string;
  nomeDoContato: string;
  termo: string;
  mensagemAtual: string | null;
  onTermo: (termo: string) => void;
  onIr: (mensagemId: string) => void;
  onFechar: () => void;
}) {
  const t = useT();
  const busca = useBuscaEmMensagens(termo, conversaId);
  // Quem chegou por um resultado da lista já está na mensagem: a prévia nasce recolhida.
  const [previaAberta, setPreviaAberta] = useState(mensagemAtual === null);
  const [verFavoritas, setVerFavoritas] = useState(false);
  const favoritas = useMensagensFavoritas(conversaId);
  const favoritasRef = useRef<HTMLButtonElement | null>(null);
  const setaRef = useRef<HTMLButtonElement | null>(null);
  const itens = busca.resultado?.itens ?? [];
  const posicao = itens.findIndex((m) => m.id === mensagemAtual);

  function andar(passo: 1 | -1) {
    if (itens.length === 0) return;
    // Sem mensagem escolhida, as duas setas começam pela mais nova.
    const proxima = posicao < 0 ? 0 : (posicao + passo + itens.length) % itens.length;
    setPreviaAberta(false);
    onIr(itens[proxima]!.id);
  }

  const total = `${itens.length}${busca.resultado?.tem_mais ? "+" : ""}`;
  const contador = busca.procurando
    ? t("Procurando…")
    : posicao >= 0
      ? `${posicao + 1}/${total}`
      : total;

  return (
    <div className="border-b border-border">
      <div className="flex items-center gap-1 px-4 py-1.5">
        <MagnifyingGlass size={16} className="shrink-0 text-muted-foreground" aria-hidden />
        <input
          type="search"
          // Vindo da lista, o foco no campo abriria o teclado do celular por cima da mensagem.
          autoFocus={mensagemAtual === null}
          className="min-w-0 flex-1 bg-transparent py-1 pl-1 text-base outline-hidden placeholder:text-muted-foreground md:text-sm"
          aria-label={t("Buscar em toda a conversa")}
          placeholder={t("Buscar em toda a conversa")}
          value={termo}
          onChange={(e) => {
            setPreviaAberta(true);
            setVerFavoritas(false);
            onTermo(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onFechar();
            if (e.key === "Enter") {
              e.preventDefault();
              andar(e.shiftKey ? -1 : 1);
            }
          }}
        />
        {busca.vale && !busca.falhou && (
          <span role="status" className="shrink-0 px-1 text-xs tabular-nums text-muted-foreground">
            {contador}
          </span>
        )}
        <Button ref={setaRef} variant="ghost" size="sm" className="w-11 shrink-0 px-0 lg:w-8"
          aria-label={t("Resultado mais antigo")} title={t("Resultado mais antigo")}
          disabled={itens.length === 0} onClick={() => andar(1)}>
          <CaretUp size={16} aria-hidden />
        </Button>
        <Button variant="ghost" size="sm" className="w-11 shrink-0 px-0 lg:w-8"
          aria-label={t("Resultado mais novo")} title={t("Resultado mais novo")}
          disabled={itens.length === 0} onClick={() => andar(-1)}>
          <CaretDown size={16} aria-hidden />
        </Button>
        <Button ref={favoritasRef} variant="ghost" size="sm" className="w-11 shrink-0 px-0 lg:w-8"
          aria-label={t("Mensagens favoritas")} title={t("Mensagens favoritas")}
          aria-pressed={verFavoritas} onClick={() => setVerFavoritas((v) => !v)}>
          <Star size={16} weight={verFavoritas ? "fill" : "regular"} aria-hidden />
        </Button>
        <Button variant="ghost" size="sm" className="w-11 shrink-0 px-0 lg:w-8"
          aria-label={t("Fechar busca")} onClick={onFechar}>
          <X size={16} aria-hidden />
        </Button>
      </div>
      {verFavoritas && (
        <div role="region" aria-label={t("Mensagens favoritas")} className="max-h-60 overflow-y-auto border-t border-border">
          {favoritas.itens.map((m) => (
            <LinhaDaMensagemEncontrada
              key={m.id}
              mensagem={{ ...m, body: m.body.trim() || t(ROTULO_DO_TIPO[m.type] ?? "Mensagem") }}
              termo=""
              atual={m.id === mensagemAtual}
              titulo={m.direction === "outbound" ? t("Equipe") : nomeDoContato}
              onAbrir={() => {
                setVerFavoritas(false);
                setPreviaAberta(false);
                onIr(m.id);
                favoritasRef.current?.focus();
              }}
            />
          ))}
          {favoritas.itens.length === 0 && (
            <p role="status" className="px-4 py-2 text-xs text-muted-foreground">
              {favoritas.falhou
                ? t("Não consegui ler as favoritas.")
                : favoritas.carregando
                  ? t("Carregando…")
                  : t("Nenhuma mensagem favorita nesta conversa. Marque pelo menu da mensagem.")}
            </p>
          )}
        </div>
      )}
      {busca.falhou && (
        <p role="alert" className="px-4 pb-2 text-xs text-muted-foreground">
          {t("Não consegui buscar nas mensagens.")}{" "}
          <button type="button" className="underline" onClick={() => void busca.tentarDeNovo()}>
            {t("Tentar novamente")}
          </button>
        </p>
      )}
      {!verFavoritas && previaAberta && busca.resultado && itens.length === 0 && (
        <p className="px-4 pb-2 text-xs text-muted-foreground">{t("Nenhuma mensagem com esse texto.")}</p>
      )}
      {!verFavoritas && previaAberta && itens.length > 0 && (
        <div role="region" aria-label={t("Mensagens encontradas")} className="max-h-60 overflow-y-auto border-t border-border">
          {itens.map((m) => (
            <LinhaDaMensagemEncontrada
              key={m.id}
              mensagem={m}
              termo={termo}
              atual={m.id === mensagemAtual}
              titulo={m.direction === "outbound" ? t("Equipe") : nomeDoContato}
              onAbrir={() => {
                setPreviaAberta(false);
                onIr(m.id);
                // A prévia some com o botão focado: o foco segue na seta, sem abrir o teclado do celular.
                setaRef.current?.focus();
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
