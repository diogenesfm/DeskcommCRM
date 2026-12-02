"use client";
/**
 * Equipe para avisos: incluir, editar, pausar (ativo) e remover quem recebe os
 * avisos. Docs: docs/specs/avisos-e-relatorios-da-equipe.md, seção 1.
 */
import { useState } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { PencilSimple, Plus, Trash } from "@/lib/ui/icons";
import type { MembroDaEquipe } from "@/lib/avisos-equipe/equipe";
import { camposParaTexto, MODELOS_DE_CAMPOS, textoParaCampos } from "@/lib/avisos-equipe/modelos-de-campos";
import { Textarea } from "@/components/ui/textarea";
import { api } from "./api";

interface Rascunho {
  nome: string;
  telefone: string;
  empresa: string;
  funcao: string;
  apelido: string;
  campos: string;
}

const VAZIO: Rascunho = { nome: "", telefone: "", empresa: "", funcao: "", apelido: "", campos: "" };

function rascunhoDe(m: MembroDaEquipe): Rascunho {
  return {
    nome: m.nome,
    telefone: m.telefone,
    empresa: m.empresa ?? "",
    funcao: m.funcao ?? "",
    apelido: m.apelido ?? "",
    campos: camposParaTexto(m.campos_do_relatorio ?? []),
  };
}

export function CadastroDaEquipe({
  equipe,
  aoMudar,
}: {
  equipe: MembroDaEquipe[];
  aoMudar: (lista: MembroDaEquipe[]) => void;
}) {
  const t = useT();
  const [editando, setEditando] = useState<string | "novo" | null>(null);
  const [rascunho, setRascunho] = useState<Rascunho>(VAZIO);
  const [salvando, setSalvando] = useState(false);
  const empresasConhecidas = [...new Set(equipe.map((m) => m.empresa).filter((e): e is string => !!e))];

  const abrir = (alvo: MembroDaEquipe | "novo") => {
    setEditando(alvo === "novo" ? "novo" : alvo.id);
    setRascunho(alvo === "novo" ? VAZIO : rascunhoDe(alvo));
  };

  const salvar = async () => {
    setSalvando(true);
    try {
      const { campos, ...resto } = rascunho;
      const corpo = { ...resto, campos_do_relatorio: textoParaCampos(campos) };
      if (editando === "novo") {
        const criado = await api.incluir(corpo);
        aoMudar([...equipe, criado]);
        toast.success(t("Pessoa incluída na equipe."));
      } else if (editando) {
        const alterado = await api.alterar(editando, corpo);
        aoMudar(equipe.map((m) => (m.id === alterado.id ? alterado : m)));
        toast.success(t("Cadastro atualizado."));
      }
      setEditando(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setSalvando(false);
    }
  };

  const alternarAtivo = async (m: MembroDaEquipe, ativo: boolean) => {
    try {
      const alterado = await api.alterar(m.id, { ativo });
      aoMudar(equipe.map((x) => (x.id === alterado.id ? alterado : x)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  };

  const remover = async (m: MembroDaEquipe) => {
    if (!window.confirm(t("Remover esta pessoa da equipe de avisos? Os avisos já enviados continuam no histórico."))) return;
    try {
      await api.remover(m.id);
      aoMudar(equipe.filter((x) => x.id !== m.id));
      toast.success(t("Pessoa removida da equipe."));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  };

  const formulario = (
    <div className="grid gap-3 rounded-lg border border-border bg-surface-elevated p-4 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">
        {t("Nome")}
        <Input value={rascunho.nome} maxLength={120} onChange={(e) => setRascunho({ ...rascunho, nome: e.target.value })} />
      </label>
      <label className="grid gap-1 text-sm">
        {t("WhatsApp")}
        <Input
          value={rascunho.telefone}
          inputMode="tel"
          placeholder="(62) 9 8189-3454"
          onChange={(e) => setRascunho({ ...rascunho, telefone: e.target.value })}
        />
      </label>
      <label className="grid gap-1 text-sm">
        {t("Empresa")}
        <Input
          value={rascunho.empresa}
          maxLength={80}
          list="empresas-da-equipe"
          placeholder={t("Kobogó ou Elementus")}
          onChange={(e) => setRascunho({ ...rascunho, empresa: e.target.value })}
        />
        <datalist id="empresas-da-equipe">
          {empresasConhecidas.map((e) => (
            <option key={e} value={e} />
          ))}
        </datalist>
      </label>
      <label className="grid gap-1 text-sm">
        {t("Função")}
        <Input value={rascunho.funcao} maxLength={160} onChange={(e) => setRascunho({ ...rascunho, funcao: e.target.value })} />
      </label>
      <label className="grid gap-1 text-sm sm:col-span-2">
        {t("Apelido no Quadro de Metas")}
        <Input
          value={rascunho.apelido}
          maxLength={40}
          placeholder="ana"
          onChange={(e) => setRascunho({ ...rascunho, apelido: e.target.value })}
        />
        <span className="text-xs text-text-muted">
          {t("O mesmo identificador da pessoa no Quadro de Metas (letras minúsculas, sem espaço). Liga o relatório do dia à pessoa certa.")}
        </span>
      </label>
      <div className="grid gap-1 text-sm sm:col-span-2">
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="campos-do-relatorio">{t("Campos do relatório do dia")}</Label>
          <select
            aria-label={t("Usar um modelo")}
            className="h-8 rounded-md border bg-background px-2 text-xs"
            value=""
            onChange={(e) => {
              const modelo = MODELOS_DE_CAMPOS.find((m) => m.id === e.target.value);
              if (modelo) setRascunho({ ...rascunho, campos: camposParaTexto(modelo.campos) });
            }}
          >
            <option value="">{t("Usar um modelo…")}</option>
            {MODELOS_DE_CAMPOS.map((m) => (
              <option key={m.id} value={m.id}>
                {t(m.rotulo)}
              </option>
            ))}
          </select>
        </div>
        <Textarea
          id="campos-do-relatorio"
          rows={5}
          className="font-mono text-xs"
          placeholder="prospects | numero | 🎯 Prospects do dia"
          value={rascunho.campos}
          onChange={(e) => setRascunho({ ...rascunho, campos: e.target.value })}
        />
        <span className="text-xs text-text-muted">
          {t("Uma linha por número que a pessoa informa: chave do Quadro | numero, sim_nao ou texto | como aparece no relatório.")}
        </span>
      </div>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="button" disabled={salvando || !rascunho.nome.trim() || !rascunho.telefone.trim()} onClick={salvar}>
          {t("Salvar")}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setEditando(null)}>
          {t("Cancelar")}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-sm text-text-muted">
          {t("Quem recebe os avisos. Na hora de enviar, você só marca as pessoas.")}
        </p>
        {editando === null ? (
          <Button type="button" onClick={() => abrir("novo")} className="gap-1.5">
            <Plus size={16} aria-hidden />
            {t("Incluir pessoa")}
          </Button>
        ) : null}
      </div>
      {editando === "novo" ? formulario : null}
      {equipe.length === 0 && editando !== "novo" ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-text-muted">
          {t("Ninguém cadastrado ainda. Inclua as pessoas da Kobogó e da Elementus que recebem avisos.")}
        </p>
      ) : null}
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {equipe.map((m) =>
          editando === m.id ? (
            <li key={m.id} className="p-3">
              {formulario}
            </li>
          ) : (
            <li key={m.id} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {m.nome}
                  {m.apelido ? <span className="ml-2 text-xs text-text-muted">@{m.apelido}</span> : null}
                </p>
                <p className="truncate text-xs text-text-muted">
                  {[m.telefone, m.empresa, m.funcao].filter(Boolean).join(" · ")}
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs text-text-muted">
                <Switch checked={m.ativo} onCheckedChange={(v) => alternarAtivo(m, v)} aria-label={t("Recebe avisos")} />
                {m.ativo ? t("Recebe avisos") : t("Pausado")}
              </label>
              <Button type="button" size="icon" variant="ghost" aria-label={t("Editar")} onClick={() => abrir(m)}>
                <PencilSimple size={16} aria-hidden />
              </Button>
              <Button type="button" size="icon" variant="ghost" aria-label={t("Remover")} onClick={() => remover(m)}>
                <Trash size={16} aria-hidden />
              </Button>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}
