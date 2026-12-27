"use client";
/**
 * Relatórios do dia: a configuração da checagem (grupos, horário, dias,
 * telefone do resumo), o botão "Checar agora" e a lista para conferir e corrigir.
 * Docs: docs/specs/avisos-e-relatorios-da-equipe.md, seção 4.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

interface Config {
  ativo: boolean;
  grupos: string[];
  horario: string;
  dias: number[];
  tz: string;
  telefone_do_resumo: string | null;
  ultima_checagem: string | null;
  lembrete_horario: string | null;
}

interface Relatorio {
  id: string;
  data: string;
  c: Record<string, unknown>;
  checklist: { item: string; feito: boolean }[];
  obs: string | null;
  ausente: boolean;
  nota: string | null;
  aviso: string | null;
  situacao: "lido" | "a_conferir" | "corrigido" | "ausente";
  texto: string | null;
  membro: { nome: string; apelido: string | null; empresa: string | null } | null;
}

const DIAS = [1, 2, 3, 4, 5, 6, 7] as const;

/** O rótulo de cada dia, literal em cada ramo para o dicionário (não traduzir variável). */
function rotuloDoDia(n: number, t: (texto: string) => string): string {
  switch (n) {
    case 1:
      return t("Seg");
    case 2:
      return t("Ter");
    case 3:
      return t("Qua");
    case 4:
      return t("Qui");
    case 5:
      return t("Sex");
    case 6:
      return t("Sáb");
    default:
      return t("Dom");
  }
}

async function chamar<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { message?: string } } | null;
  if (!res.ok || !json || json.data === undefined) throw new Error(json?.error?.message ?? "Não foi possível concluir agora.");
  return json.data;
}

function dataCurta(d: string) {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

function CartaoDoRelatorio({ r, aoSalvar }: { r: Relatorio; aoSalvar: () => void }) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  const [valores, setValores] = useState(JSON.stringify(r.c, null, 1));
  const [obs, setObs] = useState(r.obs ?? "");
  const cor =
    r.situacao === "a_conferir" ? "border-amber-500/60" : r.situacao === "ausente" ? "border-destructive/50" : "border-border";

  const salvar = async (soConferir: boolean) => {
    try {
      let corpo: Record<string, unknown> = { conferido: true };
      if (!soConferir) {
        const c = JSON.parse(valores) as unknown;
        if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error(t("Confira o formato dos números: cada linha é chave: valor."));
        corpo = { c, obs: obs.trim() || null };
      }
      await chamar(`/api/v1/relatorios-da-equipe/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
      });
      toast.success(t("Relatório conferido."));
      setAberto(false);
      aoSalvar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  };

  return (
    <li className={`rounded-lg border p-3 ${cor}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{r.membro?.nome ?? "?"}</span>
        <span className="text-xs text-text-muted">{dataCurta(r.data)}</span>
        <span className="rounded-full border border-border px-2 text-[11px]">
          {r.situacao === "a_conferir"
            ? t("A conferir")
            : r.situacao === "ausente"
              ? t("Não veio")
              : r.situacao === "corrigido"
                ? t("Conferido")
                : t("Lido")}
        </span>
        <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => setAberto((v) => !v)}>
          {aberto ? t("Fechar") : t("Ver e corrigir")}
        </Button>
      </div>
      {r.aviso ? <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{r.aviso}</p> : null}
      {!r.ausente ? (
        <p className="mt-1 truncate text-xs text-text-muted">
          {Object.entries(r.c)
            .filter(([, v]) => v !== null)
            .map(([k, v]) => `${k}: ${v === true ? "✅" : v === false ? "❌" : String(v)}`)
            .join(" · ")}
        </p>
      ) : null}
      {aberto ? (
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div className="space-y-1">
            <Label>{t("Mensagem recebida")}</Label>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-surface-elevated p-2 text-xs">{r.texto ?? "—"}</pre>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`valores-${r.id}`}>{t("Números (como vão para o Quadro)")}</Label>
            <Textarea id={`valores-${r.id}`} rows={8} className="font-mono text-xs" value={valores} onChange={(e) => setValores(e.target.value)} />
            <Label htmlFor={`obs-${r.id}`}>{t("Observações")}</Label>
            <Textarea id={`obs-${r.id}`} rows={2} value={obs} onChange={(e) => setObs(e.target.value)} />
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={() => void salvar(false)}>
                {t("Salvar correção")}
              </Button>
              {r.situacao === "a_conferir" ? (
                <Button type="button" size="sm" variant="outline" onClick={() => void salvar(true)}>
                  {t("Está certo")}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </li>
  );
}

export function RelatoriosDaEquipe() {
  const t = useT();
  const [config, setConfig] = useState<Config | null>(null);
  const [grupos, setGrupos] = useState<{ id: string; nome: string }[]>([]);
  const [relatorios, setRelatorios] = useState<Relatorio[] | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [checando, setChecando] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const [cfg, lista] = await Promise.all([
        chamar<{ config: Config; grupos: { id: string; nome: string }[] }>("/api/v1/relatorios-da-equipe/config"),
        chamar<Relatorio[]>("/api/v1/relatorios-da-equipe"),
      ]);
      setConfig(cfg.config);
      setGrupos(cfg.grupos);
      setRelatorios(lista);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  }, [t]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (!config) return <p className="text-sm text-text-muted">{t("Carregando…")}</p>;

  const salvar = async () => {
    setSalvando(true);
    try {
      await chamar("/api/v1/relatorios-da-equipe/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...config, telefone_do_resumo: config.telefone_do_resumo || null, lembrete_horario: config.lembrete_horario || null }),
      });
      toast.success(t("Configuração salva."));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setSalvando(false);
    }
  };

  const checar = async () => {
    setChecando(true);
    try {
      const r = await chamar<{ lidos: number; aConferir: number; ausentes: number }>("/api/v1/relatorios-da-equipe/checar", { method: "POST" });
      toast.success(`${t("Checagem feita")}: ${r.lidos} ${t("lido(s)")}, ${r.aConferir} ${t("a conferir")}, ${r.ausentes} ${t("sem relatório")}.`);
      await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setChecando(false);
    }
  };

  const porDia = new Map<string, Relatorio[]>();
  for (const r of relatorios ?? []) porDia.set(r.data, [...(porDia.get(r.data) ?? []), r]);

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch checked={config.ativo} onCheckedChange={(v) => setConfig({ ...config, ativo: v })} />
            {t("Checar os relatórios automaticamente")}
          </label>
          {config.ultima_checagem ? (
            <span className="text-xs text-text-muted">
              {t("Última checagem")}: {dataCurta(config.ultima_checagem)}
            </span>
          ) : null}
        </div>
        <div className="space-y-1">
          <Label>{t("Grupos onde a equipe manda o relatório")}</Label>
          {grupos.length === 0 ? (
            <p className="text-xs text-text-muted">
              {t("Nenhum grupo nesta conexão ainda. Ligue o recebimento de grupos na conexão do WhatsApp e mande uma mensagem no grupo.")}
            </p>
          ) : (
            <div className="flex flex-wrap gap-3">
              {grupos.map((g) => (
                <label key={g.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={config.grupos.includes(g.id)}
                    onChange={(e) =>
                      setConfig({ ...config, grupos: e.target.checked ? [...config.grupos, g.id] : config.grupos.filter((x) => x !== g.id) })
                    }
                  />
                  {g.nome}
                </label>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1">
            <Label htmlFor="rel-horario">{t("Horário da checagem")}</Label>
            <Input id="rel-horario" type="time" value={config.horario} onChange={(e) => setConfig({ ...config, horario: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rel-lembrete">{t("Lembrar quem não mandou (opcional)")}</Label>
            <Input
              id="rel-lembrete"
              type="time"
              value={config.lembrete_horario ?? ""}
              onChange={(e) => setConfig({ ...config, lembrete_horario: e.target.value || null })}
            />
          </div>
          <div className="space-y-1">
            <Label>{t("Dias")}</Label>
            <div className="flex gap-2">
              {DIAS.map((n) => (
                <label key={n} className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={config.dias.includes(n)}
                    onChange={(e) => setConfig({ ...config, dias: e.target.checked ? [...config.dias, n] : config.dias.filter((x) => x !== n) })}
                  />
                  {rotuloDoDia(n, t)}
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="rel-telefone">{t("Mandar o resumo para (WhatsApp)")}</Label>
            <Input
              id="rel-telefone"
              inputMode="tel"
              placeholder="(62) 9 8189-3454"
              value={config.telefone_do_resumo ?? ""}
              onChange={(e) => setConfig({ ...config, telefone_do_resumo: e.target.value })}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={salvando} onClick={() => void salvar()}>
            {t("Salvar")}
          </Button>
          <Button type="button" variant="outline" disabled={checando} onClick={() => void checar()}>
            {checando ? t("Checando…") : t("Checar agora")}
          </Button>
        </div>
        <p className="text-xs text-text-muted">
          {t("No horário, o CRM lê o grupo, separa os números de cada relatório, marca quem não mandou e manda o resumo. Os campos de cada pessoa ficam no cadastro dela, na aba Equipe.")}
        </p>
      </section>

      {relatorios && relatorios.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-text-muted">
          {t("Nenhum relatório nos últimos 7 dias.")}
        </p>
      ) : null}
      {[...porDia.entries()].map(([dia, lista]) => (
        <section key={dia} className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{dataCurta(dia)}</h3>
          <ul className="flex flex-col gap-2">
            {lista.map((r) => (
              <CartaoDoRelatorio key={r.id} r={r} aoSalvar={() => void carregar()} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
