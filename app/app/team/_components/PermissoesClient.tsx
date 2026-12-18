"use client";

/**
 * Aba Permissões da Equipe (docs/specs/permissoes-por-cargo.md, "A tela").
 *
 * Grade recurso × cargo, agrupada como o menu; as ações especiais aparecem
 * recuadas sob a tela a que pertencem. Cada célula só oferece níveis até o
 * teto do cargo; os de cima aparecem travados. O Administrador é fixo.
 * Abaixo, as exceções por pessoa. Toda troca vale na hora (a porta lê a cada
 * requisição) e erro de escrita aparece: nada finge sucesso.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { useTeamMembers } from "@/hooks/team/useTeamMembers";
import { apiClient } from "@/lib/api/client";
import { ROTULO_DO_PAPEL } from "@/lib/auth/types";
import type { Grade, RecursoDaGrade } from "@/lib/permissoes/escrita";
import { CARGOS_AJUSTAVEIS, NIVEIS, ORDEM_DO_NIVEL, type Cargo, type Nivel } from "@/lib/permissoes/tipos";

const CHAVE = ["permissoes"] as const;

const ROTULO_DO_NIVEL: Record<Nivel, string> = {
  nenhum: "Não acessa",
  ver: "Só vê",
  gerenciar: "Gerencia",
};

const CLASSE_DO_SELETOR =
  "h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

function nivelDoCargo(r: RecursoDaGrade, c: Cargo): Nivel {
  return r.padrao[c] ?? r.fabrica[c];
}

export function PermissoesClient() {
  const t = useT();
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const [abrirExcecao, setAbrirExcecao] = useState(false);
  const [nova, setNova] = useState<{ user_id: string; recurso: string; nivel: Nivel | "" }>({ user_id: "", recurso: "", nivel: "" });

  const grade = useQuery({
    queryKey: CHAVE,
    queryFn: async () => (await apiClient.get<{ data: Grade }>("/api/v1/permissoes")).data,
  });
  const membros = useTeamMembers();

  const ativos = useMemo(
    () => (membros.data?.data ?? []).filter((m) => m.accepted_at && !m.revoked_at),
    [membros.data],
  );
  const nomeDe = (id: string) => {
    const m = ativos.find((x) => x.user_id === id);
    return m?.full_name || m?.email || id;
  };
  const quantosNoCargo = (c: Cargo) => ativos.filter((m) => m.role === c).length;

  const falhou = (e: unknown) => {
    const detalhe = e instanceof Error && e.message ? ` ${e.message}` : "";
    setErro(`${t("Não foi possível salvar.")}${detalhe}`);
  };
  const recarregar = () => qc.invalidateQueries({ queryKey: CHAVE });

  const trocar = useMutation({
    mutationFn: (v: { recurso: string; cargo: Cargo; nivel: Nivel | null }) => apiClient.put("/api/v1/permissoes", v),
    onMutate: () => setErro(null),
    onError: falhou,
    onSuccess: (_d, v) => {
      const n = quantosNoCargo(v.cargo);
      toast.success(
        t("Vale agora para {n} pessoa(s) com o cargo {cargo}.")
          .replace("{n}", String(n))
          .replace("{cargo}", t(ROTULO_DO_PAPEL[v.cargo])),
      );
      void recarregar();
    },
  });

  const restaurarTudo = useMutation({
    mutationFn: () => apiClient.delete("/api/v1/permissoes"),
    onMutate: () => setErro(null),
    onError: falhou,
    onSuccess: () => {
      toast.success(t("A grade voltou ao padrão."));
      void recarregar();
    },
  });

  const salvarExcecao = useMutation({
    mutationFn: (v: { user_id: string; recurso: string; nivel: Nivel }) => apiClient.put("/api/v1/permissoes/pessoa", v),
    onMutate: () => setErro(null),
    onError: falhou,
    onSuccess: () => {
      setAbrirExcecao(false);
      setNova({ user_id: "", recurso: "", nivel: "" });
      void recarregar();
    },
  });

  const tirarExcecao = useMutation({
    mutationFn: (v: { user_id: string; recurso: string }) =>
      apiClient.delete(`/api/v1/permissoes/pessoa?user_id=${v.user_id}&recurso=${encodeURIComponent(v.recurso)}`),
    onMutate: () => setErro(null),
    onError: falhou,
    onSuccess: () => void recarregar(),
  });

  if (grade.isLoading) return <p className="text-sm text-muted-foreground">{t("Carregando permissões…")}</p>;
  if (grade.isError || !grade.data)
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("Não foi possível carregar as permissões.")}
      </p>
    );

  const recursos = grade.data.recursos;
  const porId = new Map(recursos.map((r) => [r.id, r]));
  const grupos: Array<{ grupo: string; itens: RecursoDaGrade[] }> = [];
  for (const r of recursos.filter((x) => !x.pai)) {
    let g = grupos.find((x) => x.grupo === r.grupo);
    if (!g) grupos.push((g = { grupo: r.grupo, itens: [] }));
    g.itens.push(r, ...recursos.filter((x) => x.pai === r.id));
  }
  const pessoasAjustaveis = ativos.filter((m) => m.role !== "admin" && m.role !== "ai_operator");
  const cargoDaNova = pessoasAjustaveis.find((m) => m.user_id === nova.user_id)?.role as Cargo | undefined;
  const recursoDaNova = porId.get(nova.recurso);

  return (
    <div className="flex flex-col gap-6">
      {erro ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {erro}
        </p>
      ) : null}

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>{t("Permissões por cargo")}</CardTitle>
            <CardDescription>
              {t("O que cada cargo pode fazer em cada recurso. A troca vale na hora para todas as pessoas do cargo.")}
            </CardDescription>
          </div>
          <Button
            variant="outline"
            disabled={restaurarTudo.isPending}
            onClick={() => {
              if (window.confirm(t("Voltar a grade inteira ao padrão? As exceções por pessoa continuam."))) restaurarTudo.mutate();
            }}
          >
            {t("Voltar tudo ao padrão")}
          </Button>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2 pr-4 font-medium">{t("Recurso")}</th>
                {CARGOS_AJUSTAVEIS.map((c) => (
                  <th key={c} className="px-2 py-2 font-medium">
                    {t(ROTULO_DO_PAPEL[c])}
                  </th>
                ))}
                <th className="px-2 py-2 font-medium">{t(ROTULO_DO_PAPEL.admin)}</th>
              </tr>
            </thead>
            {grupos.map((g) => (
              <tbody key={g.grupo}>
                <tr>
                  <th colSpan={5} scope="colgroup" className="pt-4 pb-1 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t(g.grupo)}
                  </th>
                </tr>
                {g.itens.map((r) => {
                  const rotulo = t(r.rotulo);
                  return (
                    <tr key={r.id} aria-label={rotulo} className="border-b last:border-0">
                      <th scope="row" className={`py-2 pr-4 text-left font-normal ${r.pai ? "pl-6 text-muted-foreground" : ""}`}>
                        {rotulo}
                      </th>
                      {CARGOS_AJUSTAVEIS.map((c) => {
                        const atual = nivelDoCargo(r, c);
                        const alterado = r.padrao[c] !== undefined;
                        const nome = `${rotulo} — ${t(ROTULO_DO_PAPEL[c])}`;
                        return (
                          <td key={c} className="px-2 py-2 align-top">
                            <select
                              aria-label={nome}
                              className={CLASSE_DO_SELETOR}
                              value={atual}
                              disabled={trocar.isPending}
                              onChange={(e) => trocar.mutate({ recurso: r.id, cargo: c, nivel: e.target.value as Nivel })}
                            >
                              {NIVEIS.map((n) => {
                                const travado = ORDEM_DO_NIVEL[n] > ORDEM_DO_NIVEL[r.teto[c]];
                                return (
                                  <option key={n} value={n} disabled={travado}>
                                    {travado
                                      ? `🔒 ${t(ROTULO_DO_NIVEL[n])} · ${t("Ainda não liberado para este cargo")}`
                                      : t(ROTULO_DO_NIVEL[n])}
                                  </option>
                                );
                              })}
                            </select>
                            {alterado ? (
                              <div className="mt-1 flex items-center gap-1">
                                <Badge variant="secondary">{t("Alterado")}</Badge>
                                <button
                                  type="button"
                                  className="text-xs text-muted-foreground underline"
                                  aria-label={`${t("Voltar ao padrão")}: ${nome}`}
                                  onClick={() => trocar.mutate({ recurso: r.id, cargo: c, nivel: null })}
                                >
                                  {t("Voltar ao padrão")}
                                </button>
                              </div>
                            ) : null}
                          </td>
                        );
                      })}
                      <td className="px-2 py-2 text-muted-foreground">{t("Gerencia (fixo)")}</td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>{t("Exceções por pessoa")}</CardTitle>
            <CardDescription>
              {t("Valem mais que o cargo, mas nunca acima do que o cargo da pessoa permite.")}
            </CardDescription>
          </div>
          <Button variant="outline" onClick={() => setAbrirExcecao((v) => !v)}>
            {t("+ Adicionar exceção")}
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {abrirExcecao ? (
            <form
              className="grid gap-3 rounded-md border p-3 sm:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (nova.user_id && nova.recurso && nova.nivel)
                  salvarExcecao.mutate({ user_id: nova.user_id, recurso: nova.recurso, nivel: nova.nivel });
              }}
            >
              <label className="flex flex-col gap-1 text-sm">
                {t("Pessoa")}
                <select
                  aria-label={t("Pessoa")}
                  className={CLASSE_DO_SELETOR}
                  value={nova.user_id}
                  onChange={(e) => setNova({ ...nova, user_id: e.target.value, nivel: "" })}
                >
                  <option value="">{t("Escolha")}</option>
                  {pessoasAjustaveis.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {nomeDe(m.user_id)} ({t(ROTULO_DO_PAPEL[m.role as Cargo] ?? m.role)})
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                {t("Recurso")}
                <select
                  aria-label={t("Recurso")}
                  className={CLASSE_DO_SELETOR}
                  value={nova.recurso}
                  onChange={(e) => setNova({ ...nova, recurso: e.target.value, nivel: "" })}
                >
                  <option value="">{t("Escolha")}</option>
                  {recursos.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.pai ? `${t(porId.get(r.pai)?.rotulo ?? "")} › ` : ""}
                      {t(r.rotulo)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                {t("Nível")}
                <select
                  aria-label={t("Nível")}
                  className={CLASSE_DO_SELETOR}
                  value={nova.nivel}
                  onChange={(e) => setNova({ ...nova, nivel: e.target.value as Nivel })}
                >
                  <option value="">{t("Escolha")}</option>
                  {NIVEIS.map((n) => {
                    const travado =
                      !!cargoDaNova && !!recursoDaNova && ORDEM_DO_NIVEL[n] > ORDEM_DO_NIVEL[recursoDaNova.teto[cargoDaNova]];
                    return (
                      <option key={n} value={n} disabled={travado}>
                        {travado ? `🔒 ${t(ROTULO_DO_NIVEL[n])}` : t(ROTULO_DO_NIVEL[n])}
                      </option>
                    );
                  })}
                </select>
              </label>
              <div className="flex items-end">
                <Button type="submit" disabled={!nova.user_id || !nova.recurso || !nova.nivel || salvarExcecao.isPending}>
                  {t("Salvar exceção")}
                </Button>
              </div>
            </form>
          ) : null}

          {grade.data.excecoes.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("Nenhuma exceção. Todos seguem o cargo.")}</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {grade.data.excecoes.map((x) => {
                const r = porId.get(x.recurso);
                const nome = nomeDe(x.user_id);
                return (
                  <li key={`${x.user_id}:${x.recurso}`} aria-label={nome} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span>
                      <strong className="font-medium">{nome}</strong>{" "}
                      <span className="text-muted-foreground">({t(ROTULO_DO_PAPEL[x.cargo])})</span> · {t(r?.rotulo ?? x.recurso)}:{" "}
                      {t(ROTULO_DO_NIVEL[x.nivel])}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`${t("Tirar exceção")}: ${nome} — ${t(r?.rotulo ?? x.recurso)}`}
                      onClick={() => tirarExcecao.mutate({ user_id: x.user_id, recurso: x.recurso })}
                    >
                      {t("Tirar exceção")}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
