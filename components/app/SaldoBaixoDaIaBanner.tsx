"use client";

/**
 * Faixa para o administrador quando o saldo de um provedor de IA vai durar poucos
 * dias ou acabou pela conta do CRM (`lib/ai/saldo/calculo.ts`).
 *
 * É o aviso ANTES do estrago. Quando o provedor já recusou por falta de crédito,
 * quem avisa é `SaldoDaIaBanner`, e esta faixa deixa o provedor de fora.
 */
import { TriangleAlert } from "lucide-react";
import Link from "next/link";

import { useSaldoDosProvedores } from "@/hooks/ai/useSaldoDosProvedores";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { rotuloDoProvedor } from "@/lib/ai/pontos/provedores";
import { saldosQuePedemAviso } from "@/lib/ai/saldo/calculo";
import { roleAtLeast } from "@/lib/auth/types";
import { cn } from "@/lib/utils";

const DEZ_MINUTOS = 600_000;

export function SaldoBaixoDaIaBanner() {
  const t = useT();
  const { activeOrg } = useAuth();
  const isAdmin = Boolean(activeOrg && roleAtLeast(activeOrg.role, "admin"));
  const { data, isError } = useSaldoDosProvedores({
    orgId: activeOrg?.orgId,
    enabled: isAdmin,
    refetchInterval: DEZ_MINUTOS,
  });
  const avisos = isAdmin && !isError ? saldosQuePedemAviso(data ?? []) : [];
  if (avisos.length === 0) return null;

  const acabou = avisos.some((s) => s.situacao === "acabou");
  const frase = (dias: number | null) => {
    if (dias === null || dias < 1) return t("menos de 1 dia");
    return `${dias} ${dias === 1 ? t("dia") : t("dias")}`;
  };

  return (
    <div
      role={acabou ? "alert" : "status"}
      data-testid="aviso-saldo-baixo"
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-4 py-2 text-sm backdrop-blur",
        acabou
          ? "border-red-300 bg-red-100/95 text-red-950 dark:border-red-800/60 dark:bg-red-950/80 dark:text-red-50"
          : "border-amber-300 bg-amber-100/95 text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/80 dark:text-amber-50",
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span className="break-words">
          <strong>{acabou ? t("O saldo da IA acabou") : t("O saldo da IA está acabando")}</strong>
          {": "}
          {avisos
            .map((s) => {
              const nome = t(rotuloDoProvedor(s.provider) ?? s.provider);
              return `${nome} (${s.situacao === "acabou" ? t("sem saldo") : `${t("deve durar")} ${frase(s.dias_restantes)}`})`;
            })
            .join(", ")}
          {". "}
          {t("Recarregue o saldo na conta do provedor.")}
        </span>
      </div>
      <Link
        href="/app/ai/usage"
        className="rounded-md border border-current px-3 py-1 font-medium hover:bg-black/5 dark:hover:bg-white/10"
      >
        {t("Ver saldo")}
      </Link>
    </div>
  );
}
