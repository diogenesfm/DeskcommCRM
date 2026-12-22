"use client";
/**
 * A chave "Auditoria semanal", no topo da aba Auditoria.
 *
 * É a mesma `auditoria_ativa` da aba Configurar, gravada pelo mesmo PUT (só
 * admin, com registro na auditoria do sistema): quem abria a aba Auditoria não
 * achava onde ligar ou desligar. Muda só essa chave; o resto da configuração vai
 * como estava. Desligada, a rodada semanal para; o botão "Auditar agora" segue
 * valendo para o admin. Quem não é admin vê a situação, sem mexer.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { api, corpoDaConfig, type ConfigDaApi } from "./api";

export const DIAS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];

export function ChaveDaAuditoria({ config, aoSalvar }: { config: ConfigDaApi; aoSalvar: (c: ConfigDaApi) => void }) {
  const t = useT();
  const [ativa, setAtiva] = useState(config.auditoria_ativa);
  const [salvando, setSalvando] = useState(false);

  const mudar = async (valor: boolean) => {
    const nova = { ...config, auditoria_ativa: valor };
    setAtiva(valor);
    setSalvando(true);
    try {
      await api.salvarConfig(corpoDaConfig(nova));
      toast.success(valor ? t("Auditoria semanal ligada.") : t("Auditoria semanal desligada."));
      aoSalvar(nova);
    } catch (e) {
      setAtiva(!valor);
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setSalvando(false);
    }
  };

  const dia = t(DIAS[config.auditoria_dia - 1] ?? DIAS[0]!).toLowerCase();
  return (
    <div className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
      <Switch
        aria-label={t("Auditoria semanal")}
        checked={ativa}
        disabled={!config.pode_editar || salvando}
        onCheckedChange={(v) => void mudar(v)}
      />
      <span>
        <strong className="font-medium">{t("Auditoria semanal")}</strong>
        <br />
        <span className="text-xs text-text-muted">
          {ativa ? t("Ligada: roda toda {dia}, depois das 7h.").replace("{dia}", dia) : t("Desligada: só roda pelo botão Auditar agora.")}
        </span>
        {config.pode_editar ? null : (
          <span className="block text-xs text-text-muted">{t("Só o administrador liga ou desliga a auditoria.")}</span>
        )}
      </span>
    </div>
  );
}
