"use client";
/** O nome da empresa em que a janela vai agir (importar, exportar, conectar). */
import { Storefront } from "@/lib/ui/icons";
import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";

export function EmpresaDaJanela() {
  const t = useT();
  const empresa = useActiveOrg();
  if (!empresa) return null;
  return (
    <p className="flex items-center gap-2 text-sm font-medium" data-testid="empresa-da-janela">
      <Storefront size={16} weight="duotone" aria-hidden />
      <span>
        {t("Empresa:")} {empresa.name}
      </span>
    </p>
  );
}
