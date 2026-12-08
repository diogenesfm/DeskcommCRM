"use client";
/**
 * Novo aviso à equipe: destinatários marcados, texto com a formatação do
 * WhatsApp e emojis, anexo (imagem, vídeo, documento) ou mensagem de voz, e
 * quando enviar (agora ou data e hora, com repetição). Cada pessoa recebe a
 * própria mensagem, de um a três minutos depois da anterior, e o painel de
 * risco avisa o que aumenta a chance de bloqueio do número (seção 2.1).
 * Docs: docs/specs/avisos-e-relatorios-da-equipe.md, seção 2.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EmojiButton } from "@/components/inbox/composer/EmojiButton";
import { Microphone, Paperclip, PaperPlaneTilt, Sparkle, StopCircle, Trash, X } from "@/lib/ui/icons";
import type { MembroDaEquipe } from "@/lib/avisos-equipe/equipe";
import { aplicarMarcador, trechosDoWhatsapp, type Estilo } from "@/lib/avisos-equipe/formatacao";
import { personalizar, VARIACOES_MIN, type MidiaDoAviso } from "@/lib/avisos-equipe/lote";
import { avaliarRisco } from "@/lib/avisos-equipe/risco";
import { RiscoDoAviso } from "./RiscoDoAviso";
import { api } from "./api";

const CLASSE_DO_ESTILO: Record<Estilo, string> = {
  negrito: "font-semibold",
  italico: "italic",
  riscado: "line-through",
  mono: "font-mono text-[0.92em]",
};

function Previa({ texto }: { texto: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-sm">
      {trechosDoWhatsapp(texto).map((tr, i) => (
        <span key={i} className={tr.estilos.map((e) => CLASSE_DO_ESTILO[e]).join(" ")}>
          {tr.texto}
        </span>
      ))}
    </p>
  );
}

function agoraMaisUmMinuto(): { data: string; hora: string } {
  const d = new Date(Date.now() + 60_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return { data: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hora: `${p(d.getHours())}:${p(d.getMinutes())}` };
}

export function NovoAviso({ equipe, aoAgendar }: { equipe: MembroDaEquipe[]; aoAgendar: () => void }) {
  const t = useT();
  const ativos = useMemo(() => equipe.filter((m) => m.ativo), [equipe]);
  const grupos = useMemo(() => {
    const porEmpresa = new Map<string, MembroDaEquipe[]>();
    for (const m of ativos) {
      const chave = m.empresa ?? t("Sem empresa");
      porEmpresa.set(chave, [...(porEmpresa.get(chave) ?? []), m]);
    }
    return [...porEmpresa.entries()];
  }, [ativos, t]);

  const [marcados, setMarcados] = useState<string[]>([]);
  const [texto, setTexto] = useState("");
  const [midia, setMidia] = useState<MidiaDoAviso | null>(null);
  const [subindo, setSubindo] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [quando, setQuando] = useState<"agora" | "agendar">("agendar");
  const [data, setData] = useState("");
  const [hora, setHora] = useState("");
  const [recorrencia, setRecorrencia] = useState("nenhuma");
  const [intervaloDias, setIntervaloDias] = useState("");
  const [termino, setTermino] = useState("");
  const [enviando, setEnviando] = useState(false);
  // Padrão 10 minutos: o aviso recorrente nunca sai sempre no mesmo minuto.
  const [variacaoMin, setVariacaoMin] = useState(10);
  const [jaNoDia, setJaNoDia] = useState<{ data: string; quantidade: number } | null>(null);
  const [comClaude, setComClaude] = useState(false);
  const [pedido, setPedido] = useState("");
  const [tom, setTom] = useState("cordial");
  const [gerando, setGerando] = useState(false);
  const caixa = useRef<HTMLTextAreaElement>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const gravador = useRef<MediaRecorder | null>(null);

  const alternar = (id: string) => setMarcados((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  const marcarGrupo = (ms: MembroDaEquipe[]) => {
    const ids = ms.map((m) => m.id);
    const todos = ids.every((id) => marcados.includes(id));
    setMarcados((xs) => (todos ? xs.filter((x) => !ids.includes(x)) : [...new Set([...xs, ...ids])]));
  };

  const marcar = (marcador: "*" | "_" | "~" | "```") => {
    const el = caixa.current;
    const inicio = el?.selectionStart ?? texto.length;
    const fim = el?.selectionEnd ?? texto.length;
    const r = aplicarMarcador(texto, inicio, fim, marcador);
    setTexto(r.texto);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(r.cursor, r.cursor);
    });
  };

  const inserir = (trecho: string) => {
    const el = caixa.current;
    const inicio = el?.selectionStart ?? texto.length;
    const fim = el?.selectionEnd ?? texto.length;
    setTexto(texto.slice(0, inicio) + trecho + texto.slice(fim));
  };

  const subir = async (blob: Blob, nome: string, voz: boolean) => {
    setSubindo(true);
    try {
      setMidia(await api.subirAnexo(blob, nome, voz));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Erro ao subir o arquivo."));
    } finally {
      setSubindo(false);
    }
  };

  const gravar = async () => {
    if (gravando) {
      gravador.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const partes: Blob[] = [];
      rec.ondataavailable = (e) => partes.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        setGravando(false);
        const blob = new Blob(partes, { type: rec.mimeType || "audio/webm" });
        void subir(blob, `voz.${blob.type.includes("mp4") ? "m4a" : "webm"}`, true);
      };
      gravador.current = rec;
      rec.start();
      setGravando(true);
    } catch {
      toast.error(t("Não consegui usar o microfone. Confira a permissão do navegador."));
    }
  };

  const ehAudio = midia?.tipo === "audio";

  const fuso = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo";
  const momentoDaTela = quando === "agora" ? agoraMaisUmMinuto() : { data, hora };
  const dataDoEnvio = momentoDaTela.data;

  // Quantas mensagens a empresa já tem para o dia escolhido: entra na conta do risco.
  useEffect(() => {
    if (!dataDoEnvio) return;
    let vivo = true;
    api
      .volumeDoDia(dataDoEnvio, fuso)
      .then((r) => {
        if (vivo) setJaNoDia({ data: dataDoEnvio, quantidade: r.no_dia });
      })
      .catch(() => {
        if (vivo) setJaNoDia(null);
      });
    return () => {
      vivo = false;
    };
  }, [dataDoEnvio, fuso]);

  const risco = avaliarRisco({
    destinatarios: marcados.length,
    texto,
    temMidia: !!midia,
    recorrencia: quando === "agora" ? "nenhuma" : recorrencia,
    intervaloDias: intervaloDias ? Number(intervaloDias) : null,
    hora: momentoDaTela.hora || null,
    variacaoMin: quando === "agora" ? 0 : variacaoMin,
    jaNoDia: jaNoDia && jaNoDia.data === dataDoEnvio ? jaNoDia.quantidade : 0,
  });

  const gerar = async () => {
    if (pedido.trim().length < 3) return toast.error(t("Escreva em poucas palavras o que o aviso precisa dizer."));
    if (texto.trim() && !window.confirm(t("Substituir o texto atual pelo do Claude?"))) return;
    setGerando(true);
    try {
      const r = await api.rascunho({ pedido, tom, membros: marcados });
      setTexto(r.texto);
      setComClaude(false);
      toast.success(t("Rascunho pronto. Revise antes de agendar."));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setGerando(false);
    }
  };

  const enviar = async () => {
    if (marcados.length === 0) return toast.error(t("Marque quem recebe o aviso."));
    if (!texto.trim() && !midia) return toast.error(t("Escreva a mensagem ou anexe um arquivo."));
    if (ehAudio && texto.trim()) return toast.error(t("Mensagem de voz vai sem texto. Apague o texto ou envie em outro aviso."));
    const momento = quando === "agora" ? agoraMaisUmMinuto() : { data, hora };
    if (!momento.data || !momento.hora) return toast.error(t("Escolha a data e a hora."));
    if (quando === "agendar" && new Date(`${momento.data}T${momento.hora}`).getTime() <= Date.now()) {
      return toast.error(t("Escolha um horário no futuro."));
    }
    if (recorrencia === "a_cada_n_dias" && !intervaloDias) return toast.error(t("Informe de quantos em quantos dias."));
    if (
      risco.nivel === "alto" &&
      !window.confirm(t("Este aviso tem risco alto de bloqueio do número. Agendar mesmo assim?"))
    ) {
      return;
    }
    setEnviando(true);
    try {
      const r = await api.criarAviso({
        membros: marcados,
        body: texto,
        midia,
        recorrencia: quando === "agora" ? "nenhuma" : recorrencia,
        intervalo_dias: recorrencia === "a_cada_n_dias" ? Number(intervaloDias) : null,
        inicio_local: `${momento.data}T${momento.hora}`,
        termino_local: quando === "agendar" && recorrencia !== "nenhuma" && termino ? `${termino}T23:59` : null,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo",
        se_desconectado: "esperar",
        variacao_min: quando === "agora" ? 0 : variacaoMin,
      });
      if (r.falhas.length) {
        toast.warning(t("Aviso agendado, mas alguém ficou de fora. Confira os telefones na aba Equipe."));
      } else {
        toast.success(t("Aviso agendado."));
      }
      setMarcados([]);
      setTexto("");
      setMidia(null);
      aoAgendar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setEnviando(false);
    }
  };

  const exemplo = ativos.find((m) => marcados.includes(m.id));

  if (ativos.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-text-muted">
        {t("Cadastre a equipe na aba Equipe para começar a enviar avisos.")}
      </p>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <section className="flex flex-col gap-3" aria-label={t("Quem recebe")}>
        <h2 className="text-sm font-semibold">{t("Quem recebe")}</h2>
        {grupos.map(([empresa, ms]) => (
          <div key={empresa} className="rounded-lg border border-border">
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <span className="text-sm font-medium">{empresa}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => marcarGrupo(ms)}>
                {ms.every((m) => marcados.includes(m.id)) ? t("Desmarcar todos") : t("Marcar todos")}
              </Button>
            </div>
            <ul className="flex flex-col">
              {ms.map((m) => (
                <li key={m.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-surface-elevated">
                    <input type="checkbox" checked={marcados.includes(m.id)} onChange={() => alternar(m.id)} />
                    <span className="min-w-0 flex-1 truncate">{m.nome}</span>
                    {m.funcao ? <span className="truncate text-xs text-text-muted">{m.funcao}</span> : null}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="text-xs text-text-muted">
          {marcados.length} {marcados.length === 1 ? t("pessoa marcada") : t("pessoas marcadas")}
        </p>
      </section>

      <section className="flex flex-col gap-4" aria-label={t("Mensagem")}>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <Button type="button" size="sm" variant="outline" className="font-bold" aria-label={t("Negrito")} onClick={() => marcar("*")}>
              B
            </Button>
            <Button type="button" size="sm" variant="outline" className="italic" aria-label={t("Itálico")} onClick={() => marcar("_")}>
              I
            </Button>
            <Button type="button" size="sm" variant="outline" className="line-through" aria-label={t("Riscado")} onClick={() => marcar("~")}>
              S
            </Button>
            <Button type="button" size="sm" variant="outline" className="font-mono" aria-label={t("Monoespaçado")} onClick={() => marcar("```")}>
              {"</>"}
            </Button>
            <EmojiButton onPick={inserir} />
            <Button type="button" size="sm" variant="ghost" onClick={() => inserir("{nome}")}>
              {t("Inserir {nome}")}
            </Button>
            <Button type="button" size="sm" variant="outline" className="ml-auto gap-1.5" disabled={ehAudio} onClick={() => setComClaude((v) => !v)}>
              <Sparkle size={14} aria-hidden />
              {t("Gerar com o Claude")}
            </Button>
          </div>
          {comClaude ? (
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-elevated p-3">
              <Label htmlFor="aviso-pedido">{t("O que o aviso precisa dizer?")}</Label>
              <Textarea
                id="aviso-pedido"
                rows={3}
                maxLength={2000}
                value={pedido}
                placeholder={t("Ex.: lembrar a equipe da reunião de amanhã às 9h e pedir os números da semana")}
                onChange={(e) => setPedido(e.target.value)}
              />
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={t("Tom")}
                  className="h-9 rounded-md border bg-background px-2 text-sm"
                  value={tom}
                  onChange={(e) => setTom(e.target.value)}
                >
                  <option value="cordial">{t("Cordial")}</option>
                  <option value="direto">{t("Direto")}</option>
                  <option value="animado">{t("Animado")}</option>
                  <option value="formal">{t("Formal")}</option>
                </select>
                <Button type="button" size="sm" disabled={gerando} onClick={() => void gerar()}>
                  {gerando ? t("Gerando…") : t("Gerar rascunho")}
                </Button>
                <span className="text-xs text-text-muted">{t("O texto entra como rascunho; nada é enviado sem você.")}</span>
              </div>
            </div>
          ) : null}
          <Textarea
            ref={caixa}
            value={texto}
            maxLength={4096}
            rows={7}
            disabled={ehAudio}
            placeholder={ehAudio ? t("Mensagem de voz vai sem texto.") : t("Bom dia, {nome}! Hoje às 9h temos reunião de alinhamento.")}
            onChange={(e) => setTexto(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={arquivo}
            type="file"
            className="hidden"
            accept="image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void subir(f, f.name, false);
            }}
          />
          <Button type="button" variant="outline" className="gap-1.5" disabled={subindo || gravando || !!midia} onClick={() => arquivo.current?.click()}>
            <Paperclip size={16} aria-hidden />
            {t("Anexar arquivo")}
          </Button>
          <Button type="button" variant={gravando ? "destructive" : "outline"} className="gap-1.5" disabled={subindo || (!!midia && !gravando)} onClick={gravar}>
            {gravando ? <StopCircle size={16} aria-hidden /> : <Microphone size={16} aria-hidden />}
            {gravando ? t("Parar gravação") : t("Gravar voz")}
          </Button>
          {subindo ? <span className="text-xs text-text-muted">{t("Enviando arquivo…")}</span> : null}
          {midia ? (
            <span className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 text-xs">
              {midia.como_voz ? t("Mensagem de voz") : (midia.nome ?? t("Arquivo"))}
              <button type="button" aria-label={t("Remover anexo")} onClick={() => setMidia(null)}>
                <Trash size={14} aria-hidden />
              </button>
            </span>
          ) : null}
        </div>

        {texto.trim() ? (
          <div className="rounded-lg border border-border bg-surface-elevated p-3">
            <p className="mb-1 text-xs text-text-muted">
              {t("Prévia")}
              {exemplo ? ` · ${exemplo.nome}` : ""}
            </p>
            <Previa texto={exemplo ? personalizar(texto, exemplo.nome) : texto} />
          </div>
        ) : null}

        <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" checked={quando === "agora"} onChange={() => setQuando("agora")} />
              {t("Enviar agora")}
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" checked={quando === "agendar"} onChange={() => setQuando("agendar")} />
              {t("Agendar")}
            </label>
          </div>
          {quando === "agendar" ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="aviso-data">{t("Data")}</Label>
                  <Input id="aviso-data" type="date" value={data} onChange={(e) => setData(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="aviso-hora">{t("Hora")}</Label>
                  <Input id="aviso-hora" type="time" value={hora} onChange={(e) => setHora(e.target.value)} />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="aviso-recorrencia">{t("Recorrência")}</Label>
                <select
                  id="aviso-recorrencia"
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  value={recorrencia}
                  onChange={(e) => setRecorrencia(e.target.value)}
                >
                  <option value="nenhuma">{t("Nenhuma (envio único)")}</option>
                  <option value="diaria">{t("Diária")}</option>
                  <option value="semanal">{t("Semanal")}</option>
                  <option value="quinzenal">{t("Quinzenal")}</option>
                  <option value="mensal">{t("Mensal")}</option>
                  <option value="trimestral">{t("Trimestral")}</option>
                  <option value="semestral">{t("Semestral")}</option>
                  <option value="anual">{t("Anual")}</option>
                  <option value="a_cada_n_dias">{t("A cada N dias")}</option>
                </select>
              </div>
              {recorrencia === "a_cada_n_dias" ? (
                <Input
                  type="number"
                  min={1}
                  max={365}
                  value={intervaloDias}
                  onChange={(e) => setIntervaloDias(e.target.value)}
                  placeholder={t("Insira de quantos em quantos dias")}
                />
              ) : null}
              <div className="space-y-1">
                <Label htmlFor="aviso-variacao">{t("Variação de horário")}</Label>
                <select
                  id="aviso-variacao"
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  value={variacaoMin}
                  onChange={(e) => setVariacaoMin(Number(e.target.value))}
                >
                  {VARIACOES_MIN.map((v) => (
                    <option key={v} value={v}>
                      {v === 0 ? t("Sem variação (sempre no minuto marcado)") : `${t("Até")} ${v} ${t("minutos depois do horário")}`}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-text-muted">
                  {t("Cada envio sai num minuto sorteado dentro dessa janela, para a rotina não ter cara de robô.")}
                </p>
              </div>
              {recorrencia !== "nenhuma" ? (
                <div className="space-y-1">
                  <Label htmlFor="aviso-termino">{t("Data de término (opcional)")}</Label>
                  <Input id="aviso-termino" type="date" value={termino} onChange={(e) => setTermino(e.target.value)} />
                </div>
              ) : null}
            </>
          ) : null}
          <p className="text-xs text-text-muted">
            {t("Cada pessoa recebe a própria mensagem, de um a três minutos depois da anterior, para proteger o número.")}
          </p>
        </div>

        {marcados.length > 0 ? <RiscoDoAviso nivel={risco.nivel} alertas={risco.alertas} /> : null}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => { setTexto(""); setMidia(null); setMarcados([]); }}>
            <X className="mr-1 size-4" aria-hidden />
            {t("Limpar")}
          </Button>
          <Button type="button" className="gap-1.5" disabled={enviando || subindo || gravando} onClick={() => void enviar()}>
            <PaperPlaneTilt size={16} aria-hidden />
            {quando === "agora" ? t("Enviar aviso") : t("Agendar aviso")}
          </Button>
        </div>
      </section>
    </div>
  );
}
