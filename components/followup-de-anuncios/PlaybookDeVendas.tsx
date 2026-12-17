"use client";
/**
 * Aba Playbook: o texto que a auditoria usa como régua (migration 9633). Cada
 * "Salvar" cria uma versão nova; as anteriores ficam para consulta.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { api, type PlaybookDaApi } from "./api";

function dataBr(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function PlaybookDeVendas() {
  const t = useT();
  const [dados, setDados] = useState<PlaybookDaApi | null>(null);
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [vendo, setVendo] = useState<number | null>(null);

  const carregar = useCallback(async () => {
    try {
      setErro(null);
      const d = await api.playbook();
      setDados(d);
      setTexto(d.ativo?.conteudo ?? d.modelo);
    } catch (e) {
      setErro(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    }
  }, [t]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const salvar = async () => {
    setSalvando(true);
    try {
      const r = await api.salvarPlaybook(texto);
      toast.success(r.sem_mudanca ? t("Nada mudou desde a última versão.") : `${t("Playbook salvo")}: ${t("versão")} ${r.versao}.`);
      await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setSalvando(false);
    }
  };

  if (erro) return <p className="text-sm text-destructive">{erro}</p>;
  if (!dados) return <p className="text-sm text-text-muted">{t("Carregando…")}</p>;

  const mudou = texto.trim() !== (dados.ativo?.conteudo ?? "").trim();
  const versaoVista = dados.versoes.find((v) => v.versao === vendo) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-sm text-text-muted">
        {t(
          "O playbook é a régua da auditoria: a IA confere se a equipe seguiu as etapas, as perguntas e as respostas a objeções escritas aqui. Escreva em texto simples, por seções. Cada vez que você salva, vira uma versão nova, e cada auditoria guarda a versão que usou.",
        )}
      </p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {dados.ativo ? (
          <span>
            {t("Versão ativa")}: <strong>{dados.ativo.versao}</strong>
          </span>
        ) : (
          <span className="text-warning">{t("Ainda sem playbook: a auditoria usa boas práticas gerais de venda.")}</span>
        )}
        <span className="text-text-muted">
          {texto.length.toLocaleString("pt-BR")} / {dados.limite.toLocaleString("pt-BR")} {t("caracteres")}
        </span>
      </div>
      <Textarea
        aria-label={t("Texto do playbook")}
        className="min-h-[420px] font-mono text-sm"
        value={texto}
        maxLength={dados.limite}
        onChange={(e) => setTexto(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={salvando || !texto.trim() || !mudou} onClick={() => void salvar()}>
          {salvando ? t("Salvando…") : t("Salvar nova versão")}
        </Button>
        {mudou && dados.ativo ? (
          <Button size="sm" variant="ghost" onClick={() => setTexto(dados.ativo?.conteudo ?? "")}>
            {t("Descartar alterações")}
          </Button>
        ) : null}
      </div>

      {dados.versoes.length > 1 ? (
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">{t("Versões anteriores")}</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {dados.versoes.slice(1).map((v) => (
              <li key={v.versao} className="flex flex-wrap items-center gap-2">
                <button type="button" className="hover:underline" onClick={() => setVendo(vendo === v.versao ? null : v.versao)}>
                  {t("Versão")} {v.versao}
                </button>
                <span className="text-xs text-text-muted">
                  {dataBr(v.created_at)}
                  {v.criado_por ? ` · ${v.criado_por}` : ""}
                </span>
              </li>
            ))}
          </ul>
          {versaoVista ? (
            <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap text-xs">{versaoVista.conteudo}</pre>
              <div>
                <Button size="sm" variant="outline" onClick={() => setTexto(versaoVista.conteudo)}>
                  {t("Usar este texto no editor")}
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
