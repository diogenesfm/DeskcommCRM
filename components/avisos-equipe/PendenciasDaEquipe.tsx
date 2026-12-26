"use client";
/**
 * Avisos de pendência: por qual conexão saem, quais valem e o papel de cada
 * pessoa da equipe (quem é no CRM, por quais conexões responde, se é gestor e se
 * recebe). Docs: docs/specs/avisos-de-pendencia.md.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, type AvisoDePendenciaEnviado, type PainelDePendencias, type PessoaDosAvisos } from "./api";

const NINGUEM = "ninguem";

function rotuloDoTipo(tipo: string, t: (texto: string) => string): string {
  switch (tipo) {
    case "abertura":
      return t("Pendências do dia");
    case "gestor":
      return t("Resumo do gestor");
    case "relatorio":
      return t("Lembrete do relatório");
    default:
      return t("Clientes sem resposta");
  }
}

function rotuloDaSituacao(situacao: string | null, t: (texto: string) => string): string {
  switch (situacao) {
    case "encaminhada":
      return t("Enviado");
    case "agendada":
      return t("Na fila");
    default:
      return t("Não saiu");
  }
}

function Pessoa({
  pessoa,
  painel,
  aoMudar,
}: {
  pessoa: PessoaDosAvisos;
  painel: PainelDePendencias;
  aoMudar: (p: PessoaDosAvisos) => void;
}) {
  const t = useT();
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="min-w-40 flex-1">
          <p className="text-sm font-medium">{pessoa.nome}</p>
          <p className="text-xs text-text-muted">{pessoa.telefone}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={pessoa.recebe_pendencias} onCheckedChange={(v) => aoMudar({ ...pessoa, recebe_pendencias: v })} />
          {t("Recebe avisos")}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={pessoa.gestor} onCheckedChange={(v) => aoMudar({ ...pessoa, gestor: v })} />
          {t("É gestor")}
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`usuario-${pessoa.id}`}>{t("Usuário no CRM")}</Label>
          <Select value={pessoa.user_id ?? NINGUEM} onValueChange={(v) => aoMudar({ ...pessoa, user_id: v === NINGUEM ? null : v })}>
            <SelectTrigger id={`usuario-${pessoa.id}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NINGUEM}>{t("Não usa o CRM")}</SelectItem>
              {painel.usuarios.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.nome ?? t("Usuário sem nome")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">{t("Responde pelas conexões")}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {painel.canais.map((c) => (
              <label key={c.id} className="flex min-h-11 items-center gap-2 text-sm lg:min-h-8">
                <input
                  type="checkbox"
                  checked={pessoa.conexoes.includes(c.id)}
                  onChange={(e) =>
                    aoMudar({ ...pessoa, conexoes: e.target.checked ? [...pessoa.conexoes, c.id] : pessoa.conexoes.filter((x) => x !== c.id) })
                  }
                />
                {c.nome}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </li>
  );
}

function UltimosAvisos({ envios }: { envios: AvisoDePendenciaEnviado[] }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const quando = (iso: string) =>
    new Date(iso).toLocaleString(idioma, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{t("Últimos avisos")}</h3>
      {envios.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-text-muted">{t("Nenhum aviso enviado ainda.")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {envios.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm">
              <span className="text-xs text-text-muted">{quando(e.created_at)}</span>
              <span className="font-medium">{e.nome ?? "?"}</span>
              <span>{rotuloDoTipo(e.tipo, t)}</span>
              {e.clientes ? (
                <span className="text-xs text-text-muted">
                  {t("Clientes")}: {e.clientes}
                </span>
              ) : null}
              {e.tarefas ? (
                <span className="text-xs text-text-muted">
                  {t("Tarefas")}: {e.tarefas}
                </span>
              ) : null}
              <span className="ml-auto text-xs text-text-muted">{rotuloDaSituacao(e.situacao, t)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function PendenciasDaEquipe({ aoIrParaEquipe }: { aoIrParaEquipe: () => void }) {
  const t = useT();
  const [painel, setPainel] = useState<PainelDePendencias | null>(null);
  const [erro, setErro] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setPainel(await api.pendencias());
      setErro(false);
    } catch {
      setErro(true);
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (erro && !painel) {
    return (
      <div className="flex flex-col items-start gap-2 text-sm">
        <p>{t("Não foi possível concluir agora.")}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void carregar()}>
          {t("Tentar de novo")}
        </Button>
      </div>
    );
  }
  if (!painel) return <p className="text-sm text-text-muted">{t("Carregando…")}</p>;

  const { config } = painel;
  const mudar = (parte: Partial<PainelDePendencias["config"]>) => setPainel({ ...painel, config: { ...config, ...parte } });
  const enviam = painel.canais.filter((c) => c.envia);
  const escolhida = enviam.find((c) => c.id === config.channel_session_id);
  const semQuemReceba = config.ativo && !painel.membros.some((m) => m.recebe_pendencias);

  const salvar = async () => {
    setSalvando(true);
    try {
      await api.salvarPendencias({
        ativo: config.ativo,
        channel_session_id: escolhida?.id ?? null,
        sem_resposta: config.sem_resposta,
        abertura: config.abertura,
        resumo_do_gestor: config.resumo_do_gestor,
        membros: painel.membros.map(({ id, user_id, gestor, recebe_pendencias, conexoes }) => ({
          id,
          user_id,
          gestor,
          recebe_pendencias,
          // Conexão arquivada depois de escolhida some da tela e não volta no salvar.
          conexoes: conexoes.filter((c) => painel.canais.some((x) => x.id === c)),
        })),
      });
      toast.success(t("Configuração salva."));
      await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {painel.meta_minutos === null ? (
        <p className="rounded-lg border border-amber-500/60 p-3 text-sm">
          {t("Falta o horário comercial e a meta de resposta. Sem eles, nenhum aviso sai.")}{" "}
          <Link className="underline" href="/app/settings/atendimento">
            {t("Preencher em Configurações › Atendimento")}
          </Link>
        </p>
      ) : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Switch checked={config.ativo} onCheckedChange={(v) => mudar({ ativo: v })} />
          {t("Avisar a equipe das pendências pelo WhatsApp")}
        </label>
        <div className="max-w-md space-y-1">
          <Label htmlFor="pendencias-conexao">{t("Conexão que envia os avisos")}</Label>
          <Select value={escolhida?.id ?? ""} onValueChange={(v) => mudar({ channel_session_id: v })}>
            <SelectTrigger id="pendencias-conexao">
              <SelectValue placeholder={t("Escolha a conexão")} />
            </SelectTrigger>
            <SelectContent>
              {enviam.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.nome}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {escolhida && !escolhida.conectada ? (
            <p className="text-xs text-amber-700 dark:text-amber-400">{t("Esta conexão está fora do ar: os avisos param até ela voltar.")}</p>
          ) : null}
        </div>
        <div className="flex flex-col gap-3">
          <label className="flex items-start gap-2 text-sm">
            <Switch checked={config.sem_resposta} onCheckedChange={(v) => mudar({ sem_resposta: v })} />
            <span>
              {t("Clientes sem resposta")}
              <span className="block text-xs text-text-muted">
                {t("Quando a espera passa da meta, em horário comercial.")}
                {painel.meta_minutos !== null ? ` ${t("Meta")}: ${painel.meta_minutos} min.` : ""}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <Switch checked={config.abertura} onCheckedChange={(v) => mudar({ abertura: v })} />
            <span>
              {t("Pendências do dia")}
              <span className="block text-xs text-text-muted">
                {t("Na abertura: clientes esperando desde antes e tarefas atrasadas. Sem pendência, nada é enviado.")}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <Switch checked={config.resumo_do_gestor} onCheckedChange={(v) => mudar({ resumo_do_gestor: v })} />
            <span>
              {t("Resumo do gestor")}
              <span className="block text-xs text-text-muted">{t("Às 12h e às 17h, se houver cliente esperando há mais de 1 hora.")}</span>
            </span>
          </label>
        </div>
        <p className="text-xs text-text-muted">
          {t("Cada pessoa recebe no máximo uma mensagem a cada 30 minutos e 8 por dia. O texto do cliente nunca vai no aviso.")}
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t("Quem cuida de quê")}</h3>
        <p className="text-xs text-text-muted">
          {t("O aviso vai para o responsável pela conversa. Sem responsável, para quem responde pela conexão. Sem ninguém, para o gestor.")}
        </p>
        {painel.membros.length === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border p-4 text-sm">
            <p>{t("Cadastre primeiro as pessoas da equipe.")}</p>
            <Button type="button" size="sm" variant="outline" onClick={aoIrParaEquipe}>
              {t("Ir para Equipe")}
            </Button>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {painel.membros.map((m) => (
              <Pessoa
                key={m.id}
                pessoa={m}
                painel={painel}
                aoMudar={(p) => setPainel({ ...painel, membros: painel.membros.map((x) => (x.id === p.id ? p : x)) })}
              />
            ))}
          </ul>
        )}
        {semQuemReceba ? (
          <p className="text-xs text-amber-700 dark:text-amber-400">{t("Ninguém está marcado para receber: nenhum aviso vai sair.")}</p>
        ) : null}
      </section>

      <Button type="button" className="self-start" disabled={salvando} onClick={() => void salvar()}>
        {t("Salvar")}
      </Button>

      <UltimosAvisos envios={painel.envios} />
    </div>
  );
}
