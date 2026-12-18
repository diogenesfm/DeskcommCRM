"use client";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import { useT } from "@/hooks/i18n/useT";
import * as tocador from "@/lib/inbox/tocador-de-audio";
import type { Message } from "@/lib/types/messaging";
import { Pause, Play, Queue, X } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

import { fmt, RATES } from "./AudioPlayer";

type Fio = InfiniteData<{ data: Message[] }>;

/** O áudio logo depois de `id` na conversa. Outra mensagem no meio encerra a sequência. */
export function proximoAudio(mensagens: readonly Message[], id: string): tocador.AudioNaFila | null {
  const fala = mensagens
    .filter((m) => m.type !== "reaction")
    .sort((a, b) => Date.parse(a.sent_at ?? a.created_at) - Date.parse(b.sent_at ?? b.created_at));
  const onde = fala.findIndex((m) => m.id === id);
  const seguinte = onde < 0 ? undefined : fala[onde + 1];
  if (!seguinte || seguinte.type !== "audio" || seguinte.revoked_at) return null;
  return { id: seguinte.id, conversationId: seguinte.conversation_id, mime: seguinte.media_mime ?? null };
}

const nomes = new Map<string, string>();

/** A barra do painel da conversa, com as ligações do tocador. Uma por tela. */
export function BarraDeAudio({
  conversaAberta,
  onAbrirConversa,
}: {
  conversaAberta: { id: string; nome: string } | null;
  onAbrirConversa: (id: string) => void;
}) {
  const qc = useQueryClient();
  useEffect(() => {
    if (conversaAberta) nomes.set(conversaAberta.id, conversaAberta.nome);
  }, [conversaAberta]);

  useEffect(
    () =>
      tocador.definirProximo((atual) => {
        const fio = qc.getQueryData<Fio>(["messages", atual.conversationId]);
        return fio ? proximoAudio(fio.pages.flatMap((p) => p.data), atual.id) : null;
      }),
    [qc],
  );
  // Saiu da caixa de entrada: sem barra na tela, nada pode seguir tocando.
  useEffect(() => () => tocador.parar(), []);

  return <FaixaDoAudio onAbrirConversa={onAbrirConversa} />;
}

/**
 * O desenho: o áudio que continua tocando depois de trocar de conversa. O clique no
 * nome volta para a conversa dele. Some quando o balão do áudio está na tela.
 */
export function FaixaDoAudio({
  onAbrirConversa,
  className,
}: {
  onAbrirConversa: (id: string) => void;
  className?: string;
}) {
  const t = useT();
  const audio = useSyncExternalStore(tocador.inscrever, tocador.semBalaoNaTela, () => null);
  const emSequencia = useSyncExternalStore(tocador.inscrever, tocador.sequenciaLigada, () => true);
  if (!audio) return null;

  const nome = nomes.get(audio.conversationId) ?? t("Conversa");
  const botao =
    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-primary transition-colors hover:bg-primary/10 lg:h-8 lg:w-8";
  return (
    <div
      role="region"
      aria-label={t("Áudio em reprodução")}
      data-testid="barra-de-audio"
      className={cn("flex items-center gap-2 border-b border-border bg-accent-soft px-3 py-1", className)}
    >
      <button
        type="button"
        className={botao}
        aria-label={audio.tocando ? t("Pausar áudio") : t("Reproduzir áudio")}
        onClick={tocador.alternar}
      >
        {audio.tocando ? <Pause size={16} weight="fill" aria-hidden /> : <Play size={16} weight="fill" aria-hidden />}
      </button>
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        title={t("Voltar para a conversa do áudio")}
        onClick={() => onAbrirConversa(audio.conversationId)}
      >
        <span className="block truncate text-sm font-medium">{nome}</span>
        <span className="block text-[11px] tabular-nums text-text-muted">
          {fmt(audio.tempo)} / {fmt(audio.duracao)}
        </span>
      </button>
      <button
        type="button"
        className={cn(botao, "w-auto min-w-11 px-1 text-xs font-semibold tabular-nums")}
        aria-label={`${t("Velocidade de reprodução")}: ${audio.velocidade}x`}
        onClick={() =>
          tocador.definirVelocidade(RATES[(RATES.indexOf(audio.velocidade as (typeof RATES)[number]) + 1) % RATES.length]!)
        }
      >
        {audio.velocidade}x
      </button>
      <button
        type="button"
        className={cn(botao, !emSequencia && "text-text-subtle")}
        aria-pressed={emSequencia}
        aria-label={t("Tocar áudios em sequência")}
        title={t("Tocar áudios em sequência")}
        onClick={() => tocador.definirSequencia(!emSequencia)}
      >
        <Queue size={16} aria-hidden />
      </button>
      <button type="button" className={botao} aria-label={t("Fechar áudio")} onClick={tocador.parar}>
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}
