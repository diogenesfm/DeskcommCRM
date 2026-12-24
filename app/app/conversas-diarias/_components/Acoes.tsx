"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

/** Contar 100 dias passa do prazo padrão do cliente. */
const PRAZO = 120_000;

/** A mensagem do servidor, com a primeira linha errada do arquivo quando houver. */
export function motivoDaFalha(err: unknown, padrao: string): string {
  if (!(err instanceof ApiError) || err.semEnvelope) return padrao;
  const erros: unknown = err.details;
  const detalhe = Array.isArray(erros) ? erros.slice(0, 3).join(" ") : "";
  return [err.message, detalhe].filter(Boolean).join(" ");
}

export function Acoes({ periodo, isAdmin }: { periodo: { de: string; ate: string }; isAdmin: boolean }) {
  const t = useT();
  const router = useRouter();
  const arquivo = useRef<HTMLInputElement>(null);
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

  const recalcular = () =>
    executar(async () => {
      const r = await apiClient.post<{ data: { recalculados: number } }>("/api/v1/conversas-diarias", periodo, {
        timeoutMs: PRAZO,
      });
      return `${t("Dias recalculados:")} ${r.data.recalculados}`;
    });

  const importar = (f: File) =>
    executar(async () => {
      const r = await apiClient.post<{ data: { importados: number; ignorados: number } }>(
        "/api/v1/conversas-diarias/importar",
        { csv: await f.text() },
        { timeoutMs: PRAZO },
      );
      const ignorados = r.data.ignorados ? ` ${t("Já contados por este CRM, mantidos:")} ${r.data.ignorados}.` : "";
      return `${t("Dias importados:")} ${r.data.importados}.${ignorados}`;
    });

  return (
    <div className="flex flex-wrap gap-2 md:ml-auto">
      <Button size="sm" variant="outline" disabled={ocupado} onClick={() => void recalcular()}>
        {ocupado ? t("Aguarde…") : t("Recalcular")}
      </Button>
      <Button size="sm" variant="outline" asChild>
        <a href={`/api/v1/conversas-diarias/exportar?de=${periodo.de}&ate=${periodo.ate}`} download>
          {t("Exportar CSV")}
        </a>
      </Button>
      {isAdmin && (
        <>
          <input
            ref={arquivo}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            aria-label={t("Arquivo CSV do histórico")}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void importar(f);
            }}
          />
          <Button size="sm" variant="outline" disabled={ocupado} onClick={() => arquivo.current?.click()}>
            {t("Importar histórico")}
          </Button>
        </>
      )}
    </div>
  );
}
