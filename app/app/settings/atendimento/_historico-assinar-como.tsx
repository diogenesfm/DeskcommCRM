"use client";
/**
 * Histórico do "Assinar como…" (admin): quem trocou o nome, em qual conversa,
 * quando, até quando e quantas vezes cada pessoa usou nos últimos 30 dias.
 * Fonte: `GET /api/v1/assinaturas-temporarias`.
 */
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { Card } from "@/components/ui/card";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

interface Uso {
  id: string;
  conversation_id: string;
  atendente: string | null;
  contato: string | null;
  nome_usado: string;
  inicio: string;
  fim: string;
  encerrada_antes: boolean;
}
interface Resposta {
  usos: Uso[];
  por_atendente: Array<{ user_id: string; atendente: string | null; vezes: number }>;
}


export function HistoricoDoAssinarComo() {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const dataHora = (iso: string) =>
    new Date(iso).toLocaleString(tagDoIdioma, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const q = useQuery({
    queryKey: ["assinaturas-temporarias"],
    queryFn: async () => (await apiClient.get<{ data: Resposta }>("/api/v1/assinaturas-temporarias")).data,
  });
  const dados = q.data;
  return (
    <Card className="max-w-3xl space-y-3 p-4" data-testid="historico-assinar-como">
      <div>
        <h2 className="text-sm font-semibold">{t("Histórico do nome alternativo")}</h2>
        <p className="text-xs text-muted-foreground">
          {t("Cada vez que alguém assinou com o nome alternativo numa conversa, nos últimos 30 dias.")}
        </p>
      </div>
      {q.isLoading && <p className="text-xs text-muted-foreground">{t("Carregando…")}</p>}
      {q.isError && <p className="text-xs text-destructive">{t("Não consegui carregar o histórico.")}</p>}
      {dados && dados.usos.length === 0 && (
        <p className="text-xs text-muted-foreground">{t("Ninguém usou o nome alternativo neste período.")}</p>
      )}
      {dados && dados.por_atendente.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {dados.por_atendente.map((p) => (
            <span key={p.user_id} className="rounded-full border px-2 py-0.5">
              {(p.atendente ?? t("Sem nome"))}: {p.vezes} {p.vezes === 1 ? t("vez") : t("vezes")}
            </span>
          ))}
        </div>
      )}
      {dados && dados.usos.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">{t("Quem")}</th>
                <th className="py-1 pr-3 font-medium">{t("Conversa")}</th>
                <th className="py-1 pr-3 font-medium">{t("Nome usado")}</th>
                <th className="py-1 pr-3 font-medium">{t("Início")}</th>
                <th className="py-1 font-medium">{t("Fim")}</th>
              </tr>
            </thead>
            <tbody>
              {dados.usos.map((u) => (
                <tr key={u.id} className="border-t">
                  <td className="py-1 pr-3">{u.atendente ?? t("Sem nome")}</td>
                  <td className="py-1 pr-3">
                    <Link className="underline" href={`/app/inbox?id=${u.conversation_id}`}>
                      {u.contato ?? t("Abrir conversa")}
                    </Link>
                  </td>
                  <td className="py-1 pr-3">{u.nome_usado}</td>
                  <td className="py-1 pr-3 tabular-nums">{dataHora(u.inicio)}</td>
                  <td className="py-1 tabular-nums">
                    {dataHora(u.fim)}
                    {u.encerrada_antes ? ` (${t("antes da hora")})` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
