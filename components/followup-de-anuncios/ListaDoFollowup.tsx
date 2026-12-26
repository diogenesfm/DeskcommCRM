"use client";
/**
 * Aba Follow-up: quem precisa de retorno, em grupos. Nada é enviado sozinho: o
 * cartão abre a conversa, copia a sugestão ou envia a mensagem que a pessoa leu.
 * O gestor filtra por pessoa; o atendente vê só os dele.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { copyToClipboard } from "@/lib/clipboard";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import type { Balde } from "@/lib/followup-de-anuncios/baldes";
import type { CartaoDoFollowup } from "@/lib/followup-de-anuncios/carregar";
import { ROTULO_DO_CANAL, type FiltroDeCanal } from "@/lib/followup-de-anuncios/vocabulario";
import { api, dataHora, haQuanto, type ListaDaApi } from "./api";
import { BotaoPreparar, MensagemDeHoje, Programados } from "./FollowupPreparado";
import { CLASSE_DO_SELECT, SeletorDeSituacao } from "./SeletorDeSituacao";

const CLASSE_DO_CANAL: Record<string, string> = {
  google: "bg-info-bg text-info-fg",
  meta: "bg-accent text-accent-foreground",
  site: "bg-success-bg text-success-fg",
  sem_origem: "bg-muted text-text-muted",
};

export function EtiquetaDoCanal({ canal }: { canal: keyof typeof ROTULO_DO_CANAL }) {
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${CLASSE_DO_CANAL[canal]}`}>{ROTULO_DO_CANAL[canal]}</span>;
}

function Cartao({ c, gestor, aoMudar }: { c: CartaoDoFollowup; gestor: boolean; aoMudar: () => void }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const espera =
    c.balde === "responder_agora"
      ? `${t("Esperando a equipe desde")} ${dataHora(c.desde, idioma)}`
      : c.balde === "retomar" || c.balde === "enviar_hoje"
        ? `${t("Cliente sem responder")} ${haQuanto(c.desde)}`
        : `${t("Retorno marcado para")} ${dataHora(c.desde, idioma)}`;
  const copiar = async () => {
    if (await copyToClipboard(c.sugestao)) toast.success(t("Sugestão copiada. Cole na conversa e ajuste se precisar."));
    else toast.error(t("Não consegui copiar. Selecione o texto e copie."));
  };
  return (
    <li className="grid gap-3 rounded-lg border border-border p-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto]">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="truncate font-medium">{c.nome}</span>
        <span className="text-xs text-text-muted">
          {c.final_do_telefone ? `${t("final")} ${c.final_do_telefone} · ` : ""}
          {t("chegou em")} {new Date(c.chegou_em).toLocaleDateString(idioma, { day: "2-digit", month: "2-digit" })}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${c.balde === "responder_agora" ? "bg-error-bg text-error-fg" : "bg-warning-bg text-warning-fg"}`}
          >
            {espera}
          </span>
          <EtiquetaDoCanal canal={c.canal} />
        </div>
        {gestor ? <span className="text-xs text-text-muted">{c.donos.map((d) => d.nome).join(", ")}</span> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-1 text-sm">
        {c.ultima_do_cliente ? (
          <p className="break-words">
            <span className="text-xs text-text-muted">
              {t("Cliente")}, {dataHora(c.ultima_do_cliente.em, idioma)}
            </span>
            <br />“{c.ultima_do_cliente.texto}”
          </p>
        ) : null}
        {c.ultima_da_equipe ? (
          <p className="break-words text-text-muted">
            <span className="text-xs">
              {t("Equipe")}, {dataHora(c.ultima_da_equipe.em, idioma)}
            </span>
            <br />“{c.ultima_da_equipe.texto}”
          </p>
        ) : null}
        {c.sequencia ? (
          <MensagemDeHoje key={c.sequencia.mensagem.id} sequencia={c.sequencia} aoMudar={aoMudar} />
        ) : c.balde !== "responder_agora" ? (
          <p className="rounded-md bg-muted px-2 py-1 text-xs">
            <span className="font-medium">{t("Sugestão")}:</span> {c.sugestao}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 md:w-44">
        <Button asChild size="sm">
          <Link href={`/app/inbox/${c.conversation_id}`}>{t("Abrir conversa")}</Link>
        </Button>
        {c.balde !== "responder_agora" && !c.sequencia ? (
          <>
            <BotaoPreparar conversationId={c.conversation_id} aoMudar={aoMudar} />
            <Button size="sm" variant="outline" onClick={() => void copiar()}>
              {t("Copiar sugestão")}
            </Button>
          </>
        ) : null}
        {gestor ? <SeletorDeSituacao contactId={c.contact_id} situacao={c.situacao} aoMudar={aoMudar} /> : null}
      </div>
    </li>
  );
}

const GRUPOS: { balde: Balde; titulo: string; explicacao: string; cor: string }[] = [
  {
    balde: "responder_agora",
    titulo: "Responder agora",
    explicacao: "O cliente escreveu por último e está esperando a equipe.",
    cor: "border-l-error",
  },
  {
    balde: "enviar_hoje",
    titulo: "Enviar hoje",
    explicacao: "Mensagens de follow-up preparadas que vencem hoje. Leia, ajuste e envie.",
    cor: "border-l-info",
  },
  {
    balde: "retornar_hoje",
    titulo: "Retornar hoje",
    explicacao: "Conversas adiadas para hoje no atendimento.",
    cor: "border-l-warning",
  },
  {
    balde: "retomar",
    titulo: "Retomar o contato",
    explicacao: "A equipe respondeu e o cliente parou de responder.",
    cor: "border-l-success",
  },
];

export function ListaDoFollowup({ canal, gestor }: { canal: FiltroDeCanal; gestor: boolean }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const [lista, setLista] = useState<ListaDaApi | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [responsavel, setResponsavel] = useState("");

  const carregar = useCallback(async () => {
    try {
      setErro(null);
      setLista(await api.lista(canal, responsavel || undefined));
    } catch (e) {
      setErro(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  }, [canal, responsavel, t]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (erro) return <p className="text-sm text-destructive">{erro}</p>;
  if (!lista) return <p className="text-sm text-text-muted">{t("Carregando…")}</p>;

  return (
    <div className="flex flex-col gap-6">
      {gestor ? (
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {t("Responsável")}
          <select className={CLASSE_DO_SELECT} value={responsavel} onChange={(e) => setResponsavel(e.target.value)}>
            <option value="">{t("Todos")}</option>
            {lista.por_pessoa.map((p) => (
              <option key={p.chave} value={p.chave}>
                {p.chave === "ninguem" ? t("Sem responsável") : p.nome} ({p.total})
              </option>
            ))}
            {responsavel && !lista.por_pessoa.some((p) => p.chave === responsavel) ? <option value={responsavel}>{t("Pessoa escolhida")} (0)</option> : null}
          </select>
        </label>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {GRUPOS.map((g) => (
          <a key={g.balde} href={`#grupo-${g.balde}`} className={`rounded-lg border border-border border-l-4 ${g.cor} p-4`}>
            <div className="text-2xl font-semibold">{lista.contagem[g.balde]}</div>
            <div className="text-sm text-text-muted">{g.titulo}</div>
          </a>
        ))}
      </div>
      {GRUPOS.map((g) => {
        const cartoes = lista.cartoes.filter((c) => c.balde === g.balde);
        return (
          <section key={g.balde} id={`grupo-${g.balde}`} className={`flex flex-col gap-3 rounded-lg border border-border border-l-4 ${g.cor} p-4`}>
            <header>
              <h2 className="font-semibold">
                {g.titulo} <span className="text-text-muted">({cartoes.length})</span>
              </h2>
              <p className="text-xs text-text-muted">{g.explicacao}</p>
            </header>
            {cartoes.length ? (
              <ul className="flex flex-col gap-2">
                {cartoes.map((c) => (
                  <Cartao key={c.conversation_id} c={c} gestor={gestor} aoMudar={() => void carregar()} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-text-muted">{t("Ninguém aqui agora.")}</p>
            )}
          </section>
        );
      })}
      <Programados lista={lista.programados} aoMudar={() => void carregar()} />
      {!gestor ? (
        <p className="text-xs text-text-muted">
          {t("Aqui aparecem as conversas em que você é o responsável e as das conexões por que você responde. Faltou alguma? Peça ao administrador para ligar você à conexão em Avisos à equipe › Pendências.")}
        </p>
      ) : null}
      <p className="text-xs text-text-muted">
        {t("Lista atualizada em")} {dataHora(lista.atualizada_em, idioma)}.{" "}
        <button type="button" className="underline" onClick={() => void carregar()}>
          {t("Atualizar")}
        </button>
      </p>
    </div>
  );
}
