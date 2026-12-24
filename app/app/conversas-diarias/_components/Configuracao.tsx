"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { Configuracao as Config, PapelDaCaixa } from "@/lib/conversas-diarias/regras";

import { motivoDaFalha } from "./Acoes";

export interface EtapaDoFunil {
  id: string;
  name: string;
  is_won: boolean;
  pipeline: { name: string };
}

/** Liga a contagem e escolhe hora, etapas, colunas e a base de contatos antiga (admin). */
export function Configuracao({
  inicial,
  caixas,
  etapas,
  conhecidos,
}: {
  inicial: Config;
  caixas: { id: string; nome: string; ids: string[] }[];
  etapas: EtapaDoFunil[];
  conhecidos: number;
}) {
  const t = useT();
  const router = useRouter();
  const [config, setConfig] = useState(inicial);
  const [ocupado, setOcupado] = useState(false);

  async function executar(acao: () => Promise<string>) {
    setOcupado(true);
    try {
      toast.success(await acao());
      router.refresh();
    } catch (err) {
      toast.error(motivoDaFalha(err, t("Não deu para concluir agora. Tente de novo.")));
    } finally {
      setOcupado(false);
    }
  }

  function salvar(e: FormEvent) {
    e.preventDefault();
    void executar(async () => {
      await apiClient.patch("/api/v1/conversas-diarias/configuracao", config);
      return t("Configuração salva.");
    });
  }

  const enviarConhecidos = (f: File) =>
    executar(async () => {
      const r = await apiClient.post<{ data: { lidos: number; novos: number } }>(
        "/api/v1/conversas-diarias/conhecidos",
        { texto: await f.text() },
        { timeoutMs: 120_000 },
      );
      return `${t("Telefones lidos:")} ${r.data.lidos}. ${t("Novos na lista:")} ${r.data.novos}.`;
    });

  const etapasMarcaveis = (chave: "etapas_followup" | "etapas_fechado", rotulo: string, ajuda: string, lista: EtapaDoFunil[]) => (
    <fieldset className="flex flex-col gap-1 text-sm">
      <legend className="font-medium">{rotulo}</legend>
      <p className="text-xs text-text-muted">{ajuda}</p>
      {lista.map((e) => (
        <label key={e.id} className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={config[chave].includes(e.id)}
            onChange={(ev) =>
              setConfig({
                ...config,
                [chave]: ev.target.checked ? [...config[chave], e.id] : config[chave].filter((x) => x !== e.id),
              })
            }
          />
          {e.name} <span className="text-xs text-text-muted">{e.pipeline.name}</span>
        </label>
      ))}
    </fieldset>
  );

  const colunaDoNumero = (papel: PapelDaCaixa, rotulo: string) => (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{rotulo}</span>
      <select
        className="h-9 rounded-md border border-border bg-background px-2"
        value={caixas.find((c) => config.caixas[papel] && c.ids.includes(config.caixas[papel]))?.id ?? ""}
        onChange={(e) => setConfig({ ...config, caixas: { ...config.caixas, [papel]: e.target.value || null } })}
      >
        <option value="">{t("Pelo nome da conexão")}</option>
        {caixas.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <Card className="p-4" data-testid="configuracao-conversas-diarias">
      <form onSubmit={salvar} className="flex flex-col gap-4">
        <h2 className="text-base font-semibold">{t("Configuração")}</h2>
        <div className="flex flex-wrap items-center gap-6 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={config.ligada} onChange={(e) => setConfig({ ...config, ligada: e.target.checked })} />
            {t("Contar as conversas todo dia")}
          </label>
          <label className="flex items-center gap-2">
            {t("Hora da contagem")}
            <select
              className="h-9 rounded-md border border-border bg-background px-2"
              value={config.hora}
              onChange={(e) => setConfig({ ...config, hora: Number(e.target.value) })}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, "0")}:00
                </option>
              ))}
            </select>
          </label>
          <span className="text-xs text-text-muted">
            {t("O dia fica como parcial nessa hora e é fechado sozinho depois da meia-noite.")}
          </span>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {colunaDoNumero("principal", t("Número da coluna Principal"))}
          {colunaDoNumero("filipi", t("Número da coluna Filipi"))}
          {etapasMarcaveis(
            "etapas_followup",
            t("Etapas que contam como follow-up"),
            t("Sem nenhuma marcada, o follow-up fica em branco."),
            etapas.filter((e) => !e.is_won),
          )}
          {etapasMarcaveis(
            "etapas_fechado",
            t("Etapas que contam como fechado"),
            t("Sem nenhuma marcada, vale toda etapa de ganho."),
            etapas.filter((e) => e.is_won),
          )}
        </div>
        <Button type="submit" size="sm" disabled={ocupado} className="self-start">
          {ocupado ? t("Salvando…") : t("Salvar")}
        </Button>
      </form>

      <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4 text-sm">
        <p>
          <strong className="font-medium">{t("Quem é equipe")}</strong>{" "}
          <span className="text-text-muted">
            {t("Contatos na categoria Equipe, os números da empresa e as pessoas cadastradas em")}
          </span>{" "}
          <Link href="/app/avisos-equipe" className="text-primary hover:underline">
            {t("Avisos à equipe")}
          </Link>
          .
        </p>
        <div>
          <strong className="font-medium">{t("Contatos que já eram da base")}</strong>
          <p className="text-text-muted">
            {t("Envie a lista de telefones do CRM antigo e essas pessoas deixam de contar como lead novo. Guardamos só um código de cada telefone, nunca o número. Depois, recalcule os dias.")}{" "}
            {t("Na lista agora:")} {conhecidos}.
          </p>
          <input
            type="file"
            accept=".csv,.txt,text/csv,text/plain"
            disabled={ocupado}
            aria-label={t("Lista de telefones do CRM antigo")}
            className="mt-2 text-sm"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void enviarConhecidos(f);
            }}
          />
        </div>
      </div>
    </Card>
  );
}
