"use client";
/**
 * Assinatura do emissor (#2066): a porta de `settings.assinatura_mensagens`.
 * Sem este cartão o recurso só ligava por SQL. A regra mora em
 * `lib/messaging/assinatura.ts`; a gravação, em `/api/v1/settings/assinatura`.
 */
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { DURACOES_DA_TROCA_MIN, LIMITE_DE_NOMES_ALTERNATIVOS, type QuemTroca } from "@/lib/messaging/assinatura";

export interface AssinaturaConfig {
  humanos: boolean;
  ia: boolean;
  nome_ia: string;
  /** #3310: a IA assina com o nome de cada agente (desligado = `nome_ia`). */
  por_agente: boolean;
  /** Os nomes do "Assinar como…", um por linha (a tela edita o texto; a API recebe a lista). */
  nomes_alternativos: string;
  duracao_min: number;
  quem_troca: QuemTroca;
  usuarios_que_trocam: string[];
}

/** Uma pessoa da equipe, para a escolha de quem pode assinar com outro nome. */
export interface PessoaDaEquipe {
  id: string;
  nome: string;
}

const OPCOES_DE_QUEM_TROCA: readonly QuemTroca[] = ["todos", "gerentes", "escolhidos"];

const ROTULO_DA_DURACAO: Record<number, string> = {
  15: "15 minutos",
  30: "30 minutos",
  60: "1 hora",
  120: "2 horas",
  240: "4 horas",
  480: "8 horas",
  720: "12 horas",
};

/** O texto da caixa vira a lista: uma linha por nome, sem linhas vazias. */
export function nomesDoTexto(texto: string): string[] {
  return texto
    .split(/\r?\n/)
    .map((n) => n.trim())
    .filter(Boolean);
}

export function AssinaturaForm({ initial, equipe = [] }: { initial: AssinaturaConfig; equipe?: PessoaDaEquipe[] }) {
  const t = useT();
  const [form, setForm] = useState(initial);
  const [salvo, setSalvo] = useState(initial);
  const [isPending, startTransition] = useTransition();
  const sujo = JSON.stringify(form) !== JSON.stringify(salvo);
  const nomes = nomesDoTexto(form.nomes_alternativos);
  const nomeInvalido = nomes.find((n) => n.length > 120 || /[*]/.test(n));
  const nomesDemais = nomes.length > LIMITE_DE_NOMES_ALTERNATIVOS;

  function alternarPessoa(id: string, marcado: boolean) {
    setForm((f) => ({
      ...f,
      usuarios_que_trocam: marcado
        ? [...new Set([...f.usuarios_que_trocam, id])]
        : f.usuarios_que_trocam.filter((u) => u !== id),
    }));
  }

  function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (nomeInvalido || nomesDemais) return;
    startTransition(async () => {
      try {
        const { nomes_alternativos: _texto, ...resto } = form;
        await apiClient.patch("/api/v1/settings/assinatura", { ...resto, nomes_alternativos: nomes });
        setSalvo(form);
        toast.success(t("Assinatura salva."));
      } catch (err) {
        toast.error(err instanceof Error ? t(err.message) : t("Não consegui salvar."));
      }
    });
  }

  const opcoes = [
    {
      chave: "humanos" as const,
      titulo: "Assinar as mensagens dos atendentes",
      corpo: "Cada atendente aparece pelo próprio nome, com as iniciais em maiúscula.",
    },
    {
      chave: "ia" as const,
      titulo: "Assinar as mensagens da IA",
      corpo: "A IA aparece pelo nome abaixo, nunca pelo nome de um atendente.",
    },
  ];

  return (
    <form onSubmit={salvar} className="flex max-w-3xl flex-col gap-4" data-testid="form-assinatura">
      <Card className="space-y-4 p-4">
        <div>
          <h2 className="text-sm font-semibold">{t("Quem fala aparece na mensagem?")}</h2>
          <p className="text-xs text-muted-foreground">
            {t(
              "Ligado, a mensagem que vai ao cliente ganha o nome de quem fala em negrito, na linha de cima. O histórico do CRM guarda o texto como foi escrito. Campanhas, lembretes e integrações por token não assinam.",
            )}
          </p>
        </div>
        {opcoes.map((o) => (
          <label key={o.chave} className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              data-testid={`assinatura-${o.chave}`}
              checked={form[o.chave]}
              disabled={isPending}
              onChange={(e) => setForm((f) => ({ ...f, [o.chave]: e.target.checked }))}
              className="mt-1 h-4 w-4 shrink-0 accent-primary"
            />
            <span className="space-y-1">
              <span className="block text-sm font-medium">{t(o.titulo)}</span>
              <span className="block text-xs text-muted-foreground">{t(o.corpo)}</span>
            </span>
          </label>
        ))}
        <div className="max-w-sm space-y-1">
          <Label htmlFor="assinatura-nome-ia">{t("Nome da IA")}</Label>
          <Input
            id="assinatura-nome-ia"
            value={form.nome_ia}
            maxLength={120}
            disabled={isPending}
            onChange={(e) => setForm((f) => ({ ...f, nome_ia: e.target.value }))}
          />
          <p className="text-xs text-muted-foreground">{t("Sem asteriscos nem quebra de linha.")}</p>
        </div>
        <div className="max-w-sm space-y-1">
          <Label htmlFor="assinatura-nome-alternativo">{t("Nomes alternativos do atendente")}</Label>
          <textarea
            id="assinatura-nome-alternativo"
            data-testid="assinatura-nome_alternativo"
            value={form.nomes_alternativos}
            rows={3}
            disabled={isPending}
            placeholder={t("Ex.: Diógenes Fidel")}
            onChange={(e) => setForm((f) => ({ ...f, nomes_alternativos: e.target.value }))}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "Um nome por linha, até 10. Na conversa, quem tem permissão escolhe um destes nomes para assinar por um tempo; depois volta ao próprio nome. Cada uso fica registrado abaixo. Vazio desliga a opção.",
            )}
          </p>
          {nomeInvalido ? (
            <p role="alert" className="text-xs text-destructive">
              {t("Os nomes não podem ter asterisco nem passar de 120 letras.")}
            </p>
          ) : null}
          {nomesDemais ? (
            <p role="alert" className="text-xs text-destructive">
              {t("No máximo 10 nomes.")}
            </p>
          ) : null}
        </div>
        <div className="max-w-sm space-y-1">
          <Label htmlFor="assinatura-duracao">{t("Por quanto tempo vale a troca")}</Label>
          <select
            id="assinatura-duracao"
            data-testid="assinatura-duracao_min"
            value={form.duracao_min}
            disabled={isPending}
            onChange={(e) => setForm((f) => ({ ...f, duracao_min: Number(e.target.value) }))}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            {DURACOES_DA_TROCA_MIN.map((m) => (
              <option key={m} value={m}>
                {t(ROTULO_DA_DURACAO[m] ?? `${m} minutos`)}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="space-y-2" data-testid="assinatura-quem_troca">
          <legend className="text-sm font-medium">{t("Quem pode assinar com outro nome")}</legend>
          {OPCOES_DE_QUEM_TROCA.map((valor) => (
            <label key={valor} className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="assinatura-quem-troca"
                value={valor}
                checked={form.quem_troca === valor}
                disabled={isPending}
                onChange={() => setForm((f) => ({ ...f, quem_troca: valor }))}
                className="h-4 w-4 accent-primary"
              />
              {valor === "todos"
                ? t("Todos os atendentes")
                : valor === "gerentes"
                  ? t("Só gerentes e administradores")
                  : t("Só as pessoas escolhidas (e os administradores)")}
            </label>
          ))}
          {form.quem_troca === "escolhidos" ? (
            <div className="ml-6 max-h-48 space-y-1 overflow-y-auto" data-testid="assinatura-pessoas">
              {equipe.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("Não consegui carregar a equipe.")}</p>
              ) : (
                equipe.map((p) => (
                  <label key={p.id} className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.usuarios_que_trocam.includes(p.id)}
                      disabled={isPending}
                      onChange={(e) => alternarPessoa(p.id, e.target.checked)}
                      className="h-4 w-4 accent-primary"
                    />
                    {p.nome}
                  </label>
                ))
              )}
            </div>
          ) : null}
        </fieldset>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            data-testid="assinatura-por_agente"
            checked={form.por_agente}
            disabled={isPending || !form.ia}
            onChange={(e) => setForm((f) => ({ ...f, por_agente: e.target.checked }))}
            className="mt-1 h-4 w-4 shrink-0 accent-primary"
          />
          <span className="space-y-1">
            <span className="block text-sm font-medium">{t("Assinar com o nome de cada agente")}</span>
            <span className="block text-xs text-muted-foreground">
              {t(
                "Ligado, cada mensagem da IA leva o nome do agente que a escreveu, como está no cadastro do agente. O Nome da IA acima fica para a mensagem sem agente.",
              )}
            </span>
          </span>
        </label>
      </Card>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={isPending || !sujo || Boolean(nomeInvalido) || nomesDemais}>
          {isPending ? t("Salvando…") : t("Salvar assinatura")}
        </Button>
        {sujo ? <span className="text-xs text-muted-foreground">{t("Há mudanças não salvas.")}</span> : null}
      </div>
    </form>
  );
}
