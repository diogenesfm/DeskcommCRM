"use client";
/**
 * Painel de risco de bloqueio do Novo aviso (docs/specs/avisos-e-relatorios-da-equipe.md,
 * seção 2.1). Mostra o nível e o porquê ANTES de agendar; não bloqueia nada.
 * A regra é de `lib/avisos-equipe/risco.ts`; aqui só mora a frase de cada motivo.
 */
import { useT } from "@/hooks/i18n/useT";
import { ShieldCheck, Warning, WarningOctagon } from "@/lib/ui/icons";
import type { AlertaDeRisco, MotivoDeRisco, NivelDeRisco } from "@/lib/avisos-equipe/risco";

function useFrase(): (motivo: MotivoDeRisco) => string {
  const t = useT();
  return (motivo) => {
    switch (motivo) {
      case "pessoas_demais":
        return t("Mais de 20 pessoas no mesmo aviso. Pelo número pessoal, divida em grupos menores ou em dias diferentes.");
      case "muitas_pessoas":
        return t("Mais de 10 pessoas no mesmo aviso. Prefira grupos menores.");
      case "texto_igual":
        return t("O mesmo texto para várias pessoas. Use {nome} para cada mensagem sair diferente.");
      case "link":
        return t("O texto tem link. Link repetido para várias pessoas é o que mais leva a denúncia e bloqueio.");
      case "fora_de_hora":
        return t("Fora do horário comercial (8h às 21h). Mensagem de madrugada ou tarde da noite parece automática.");
      case "diario_para_muitos":
        return t("Aviso todo dia para mais de 5 pessoas. Para rotina, prefira semanal ou mensal.");
      case "mesmo_minuto":
        return t("A repetição sai sempre no mesmo minuto. Ligue a variação de horário.");
      case "arquivo_para_muitos":
        return t("O mesmo arquivo para mais de 10 pessoas. Prefira mandar o arquivo só a quem precisa.");
      case "dia_lotado":
        return t("Mais de 60 mensagens agendadas para este dia. Mude a data ou divida o aviso.");
      case "dia_cheio":
        return t("Mais de 30 mensagens agendadas para este dia. Considere outra data.");
    }
  };
}

const ESTILO: Record<NivelDeRisco, string> = {
  baixo: "border-success/40 bg-success-bg",
  medio: "border-warning/40 bg-warning-bg",
  alto: "border-destructive/40 bg-destructive/10",
};

export function RiscoDoAviso({ nivel, alertas }: { nivel: NivelDeRisco; alertas: AlertaDeRisco[] }) {
  const t = useT();
  const frase = useFrase();
  const Icone = nivel === "alto" ? WarningOctagon : nivel === "medio" ? Warning : ShieldCheck;
  const titulo =
    nivel === "alto"
      ? t("Risco alto de bloqueio do número")
      : nivel === "medio"
        ? t("Atenção ao risco de bloqueio")
        : t("Risco baixo de bloqueio");
  return (
    <div role="status" className={`flex flex-col gap-2 rounded-lg border p-3 text-sm ${ESTILO[nivel]}`}>
      <p className="flex items-center gap-2 font-medium">
        <Icone size={16} aria-hidden />
        {titulo}
      </p>
      {alertas.length > 0 ? (
        <ul className="ml-6 list-disc space-y-1 text-xs">
          {alertas.map((a) => (
            <li key={a.motivo}>{frase(a.motivo)}</li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-text-muted">
          {t("Poucas pessoas, texto personalizado, horário comercial e envio espaçado: é o uso seguro do número pessoal.")}
        </p>
      )}
    </div>
  );
}
