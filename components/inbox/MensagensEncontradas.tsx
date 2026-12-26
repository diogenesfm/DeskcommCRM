"use client";
import { format, isToday } from "date-fns";

import { useT } from "@/hooks/i18n/useT";
import { useBuscaEmMensagens } from "@/hooks/inbox/useBuscaEmMensagens";
import { trechoDaMensagem, type MensagemEncontrada } from "@/lib/inbox/busca-em-mensagens";
import { cn } from "@/lib/utils";

/** Uma mensagem achada: quem, quando e o trecho com a palavra destacada. */
export function LinhaDaMensagemEncontrada({
  mensagem,
  termo,
  atual = false,
  titulo,
  onAbrir,
}: {
  mensagem: Pick<MensagemEncontrada, "sent_at" | "body">;
  termo: string;
  atual?: boolean;
  titulo: string;
  onAbrir: () => void;
}) {
  const quando = new Date(mensagem.sent_at);
  const trecho = trechoDaMensagem(mensagem.body, termo);
  return (
    <button
      type="button"
      data-testid="mensagem-encontrada"
      aria-current={atual || undefined}
      onClick={onAbrir}
      className={cn(
        "block w-full border-b border-border/70 px-3 py-2 text-left transition-colors hover:bg-surface-elevated",
        "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        atual && "bg-accent-soft",
      )}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{titulo}</span>
        <time dateTime={mensagem.sent_at} className="shrink-0 text-xs text-text-muted">
          {isToday(quando) ? format(quando, "HH:mm") : format(quando, "dd/MM/yyyy")}
        </time>
      </span>
      <span className="line-clamp-2 break-words text-xs text-text-muted">
        {trecho.antes}
        {trecho.achado && (
          <mark className="rounded-xs bg-accent-soft font-medium text-text">{trecho.achado}</mark>
        )}
        {trecho.depois}
      </span>
    </button>
  );
}

/** A parte "Mensagens" da busca da lista: aparece abaixo dos contatos encontrados. */
export function MensagensEncontradas({
  termo,
  onAbrir,
}: {
  termo: string;
  onAbrir: (conversaId: string, mensagemId: string) => void;
}) {
  const t = useT();
  const busca = useBuscaEmMensagens(termo);
  if (!busca.vale) return null;
  const itens = busca.resultado?.itens ?? [];
  return (
    <section aria-label={t("Mensagens encontradas")} data-testid="mensagens-encontradas">
      <h2 className="border-y border-border/70 bg-surface-elevated px-3 py-1.5 text-xs font-medium text-text-muted">
        {t("Mensagens")}
      </h2>
      {busca.falhou ? (
        <p role="alert" className="px-3 py-3 text-xs text-text-muted">
          {t("Não consegui buscar nas mensagens.")}{" "}
          <button type="button" className="underline" onClick={() => void busca.tentarDeNovo()}>
            {t("Tentar novamente")}
          </button>
        </p>
      ) : busca.procurando ? (
        <p role="status" className="px-3 py-3 text-xs text-text-muted">{t("Procurando…")}</p>
      ) : itens.length === 0 ? (
        <p role="status" className="px-3 py-3 text-xs text-text-muted">
          {busca.resultado?.tem_mais
            ? t("Não achei nas mensagens mais recentes. Digite mais uma palavra para refinar.")
            : t("Nenhuma mensagem com esse texto.")}
        </p>
      ) : (
        itens.map((m) => (
          <LinhaDaMensagemEncontrada
            key={m.id}
            mensagem={m}
            termo={termo}
            titulo={m.contato ?? t("Conversa")}
            onAbrir={() => onAbrir(m.conversation_id, m.id)}
          />
        ))
      )}
      {busca.resultado?.tem_mais && itens.length > 0 && (
        <p className="px-3 py-2 text-xs text-text-muted">
          {t("Esta lista mostra só parte dos resultados. Digite mais uma palavra para refinar.")}
        </p>
      )}
    </section>
  );
}
