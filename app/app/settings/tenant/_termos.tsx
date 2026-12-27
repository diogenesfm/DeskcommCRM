"use client";
/** Termos de outras empresas: nomes que não podem aparecer nos textos desta empresa. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirTermosDeOutrasEmpresas } from "@/app/actions/settings/definirTermosDeOutrasEmpresas";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";

const ERRO: Record<string, string> = {
  validation_failed: "Confira a lista: cada termo precisa ter de 3 a 60 letras, e a lista aceita até 40.",
  unauthenticated: "Sua sessão expirou. Entre de novo.",
  forbidden_tenant: "Você não está em nenhuma organização ativa.",
  forbidden_role: "Só um administrador pode mudar esta lista.",
  mfa_required: "Confirme o segundo fator para salvar esta mudança.",
  nome_da_propria_empresa: "Um dos termos faz parte do nome desta empresa. Tire-o da lista.",
  erro_ao_gravar: "Não consegui gravar agora. Tente de novo em instantes.",
};

export function TermosDeOutrasEmpresasForm({ inicial }: { inicial: string[] }) {
  const t = useT();
  const router = useRouter();
  const [texto, setTexto] = useState(inicial.join("\n"));
  const [pendente, iniciar] = useTransition();

  function salvar(evento: React.FormEvent) {
    evento.preventDefault();
    const termos = texto
      .split(/[\n,]/)
      .map((termo) => termo.trim())
      .filter((termo) => termo !== "");
    iniciar(async () => {
      const r = await definirTermosDeOutrasEmpresas({ termos });
      if (r.ok) {
        setTexto(r.termos.join("\n"));
        toast.success(t("Lista salva."));
        router.refresh();
        return;
      }
      toast.error(t(ERRO[r.error] ?? "Não consegui salvar agora."));
    });
  }

  return (
    <Card className="p-6">
      <form onSubmit={salvar} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">{t("Termos de outras empresas")}</h3>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "Nomes que não podem aparecer nos textos desta empresa. O CRM recusa resposta rápida, material de conhecimento, playbook, modelo e texto de agente que cite um deles, e a resposta da IA que citar não é enviada. A mensagem escrita por uma pessoa não é bloqueada. Um termo por linha.",
            )}
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            rows={4}
            aria-label={t("Termos de outras empresas")}
            data-testid="termos-de-outras-empresas"
          />
          <p className="text-xs text-muted-foreground">
            {t("Em branco, nada é bloqueado. Textos já salvos só são conferidos quando forem editados.")}
          </p>
        </div>
        <div>
          <Button type="submit" disabled={pendente}>
            {pendente ? t("Salvando…") : t("Salvar lista")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
