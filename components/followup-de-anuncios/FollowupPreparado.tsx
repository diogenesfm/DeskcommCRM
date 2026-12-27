"use client";
/**
 * As peças do follow-up com sequência (docs/specs/followup-com-sequencia.md): a
 * mensagem de hoje, que a pessoa lê, ajusta e envia, e as que ainda vão vencer.
 */
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import type { CartaoDoFollowup, FollowupProgramado } from "@/lib/followup-de-anuncios/carregar";
import { api, dataHora } from "./api";

/** Uma ação por vez: enquanto a rota responde, os botões ficam travados. */
function useAcao(aoMudar: () => void) {
  const t = useT();
  const [ocupado, setOcupado] = useState(false);
  const fazer = async (acao: () => Promise<unknown>, pronto: string) => {
    setOcupado(true);
    try {
      await acao();
      toast.success(pronto);
      aoMudar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setOcupado(false);
    }
  };
  return { ocupado, fazer };
}

export function MensagemDeHoje({ sequencia, aoMudar }: { sequencia: NonNullable<CartaoDoFollowup["sequencia"]>; aoMudar: () => void }) {
  const t = useT();
  const { mensagem } = sequencia;
  const [texto, setTexto] = useState(mensagem.texto);
  const { ocupado, fazer } = useAcao(aoMudar);
  const campo = `followup-${mensagem.id}`;
  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted p-2">
      <label htmlFor={campo} className="text-xs font-medium">
        {t("Mensagem")} {mensagem.ordem} {t("de")} {sequencia.total}
      </label>
      <Textarea id={campo} rows={4} maxLength={4096} value={texto} disabled={ocupado} onChange={(e) => setTexto(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={ocupado || !texto.trim()} onClick={() => void fazer(() => api.enviarFollowup(mensagem.id, texto), t("Mensagem enviada."))}>
          {ocupado ? t("Enviando…") : t("Enviar")}
        </Button>
        <Button size="sm" variant="outline" disabled={ocupado} onClick={() => void fazer(() => api.pularFollowup(mensagem.id), t("Mensagem pulada."))}>
          {t("Pular esta")}
        </Button>
        <Button size="sm" variant="ghost" disabled={ocupado} onClick={() => void fazer(() => api.cancelarFollowup(sequencia.id), t("Follow-up cancelado."))}>
          {t("Cancelar follow-up")}
        </Button>
      </div>
    </div>
  );
}

export function BotaoPreparar({ conversationId, aoMudar }: { conversationId: string; aoMudar: () => void }) {
  const t = useT();
  const { ocupado, fazer } = useAcao(aoMudar);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={ocupado}
      onClick={() => void fazer(() => api.prepararFollowup(conversationId), t("Follow-up preparado. Cada mensagem aparece aqui no dia certo."))}
    >
      {ocupado ? t("Preparando…") : t("Preparar follow-up")}
    </Button>
  );
}

const ROTULO_DO_STATUS: Record<string, string> = { enviada: "enviada", pulada: "pulada" };

function Programado({ p, aoMudar }: { p: FollowupProgramado; aoMudar: () => void }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const { ocupado, fazer } = useAcao(aoMudar);
  const proxima = p.mensagens.find((m) => m.status === "pendente");
  return (
    <li className="rounded-lg border border-border p-3">
      <details>
        <summary className="cursor-pointer text-sm">
          <span className="font-medium">{p.nome}</span>{" "}
          <span className="text-text-muted">
            {t("próxima em")} {dataHora(proxima?.vence_em, idioma)}
          </span>
        </summary>
        <ol className="mt-2 flex flex-col gap-2 text-sm">
          {p.mensagens.map((m) => (
            <li key={m.ordem} className="break-words">
              <span className="text-xs text-text-muted">
                {m.ordem}. {ROTULO_DO_STATUS[m.status] ? t(ROTULO_DO_STATUS[m.status]!) : dataHora(m.vence_em, idioma)}
              </span>
              <br />
              {m.texto}
            </li>
          ))}
        </ol>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href={`/app/inbox/${p.conversation_id}`}>{t("Abrir conversa")}</Link>
          </Button>
          <Button size="sm" variant="ghost" disabled={ocupado} onClick={() => void fazer(() => api.cancelarFollowup(p.sequencia_id), t("Follow-up cancelado."))}>
            {t("Cancelar follow-up")}
          </Button>
        </div>
      </details>
    </li>
  );
}

export function Programados({ lista, aoMudar }: { lista: FollowupProgramado[]; aoMudar: () => void }) {
  const t = useT();
  if (!lista.length) return null;
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <header>
        <h2 className="font-semibold">
          {t("Próximos dias")} <span className="text-text-muted">({lista.length})</span>
        </h2>
        <p className="text-xs text-text-muted">{t("Follow-ups preparados que ainda não venceram. Se o cliente responder, comprar ou agendar, o resto é cancelado.")}</p>
      </header>
      <ul className="flex flex-col gap-2">
        {lista.map((p) => (
          <Programado key={p.sequencia_id} p={p} aoMudar={aoMudar} />
        ))}
      </ul>
    </section>
  );
}
