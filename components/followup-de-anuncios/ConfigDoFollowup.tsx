"use client";
/** Aba Configurar: prazos da lista, texto de retomada, leitura automática, funil e auditoria. */
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { TEXTO_DE_RETOMADA_PADRAO } from "@/lib/followup-de-anuncios/vocabulario";
import { api, type ConfigDaApi } from "./api";
import { CLASSE_DO_SELECT } from "./SeletorDeSituacao";

const DIAS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];

export function ConfigDoFollowup({ inicial, aoSalvar }: { inicial: ConfigDaApi; aoSalvar: (c: ConfigDaApi) => void }) {
  const t = useT();
  const [c, setC] = useState(inicial);
  const [salvando, setSalvando] = useState(false);
  const somenteLeitura = !inicial.pode_editar;

  const salvar = async () => {
    setSalvando(true);
    try {
      await api.salvarConfig({
        dias_para_sair: c.dias_para_sair,
        horas_para_retomar: c.horas_para_retomar,
        texto_de_retomada: c.texto_de_retomada?.trim() || null,
        leitura_automatica: c.leitura_automatica,
        mover_no_funil: c.mover_no_funil,
        auditoria_ativa: c.auditoria_ativa,
        auditoria_dia: c.auditoria_dia,
        auditoria_origens: c.auditoria_origens,
      });
      toast.success(t("Configuração salva."));
      aoSalvar(c);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Não foi possível concluir agora."));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <fieldset disabled={somenteLeitura || salvando} className="flex max-w-2xl flex-col gap-6">
      {somenteLeitura ? <p className="text-sm text-text-muted">{t("Só o administrador da empresa muda a configuração.")}</p> : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <h2 className="font-semibold">{t("Lista de follow-up")}</h2>
        <div className="flex flex-wrap gap-4">
          <div className="space-y-1">
            <Label htmlFor="fu-dias">{t("Sai da lista depois de quantos dias sem conversa")}</Label>
            <Input
              id="fu-dias"
              type="number"
              min={1}
              max={120}
              className="w-28"
              value={c.dias_para_sair}
              onChange={(e) => setC({ ...c, dias_para_sair: Number(e.target.value) || 1 })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="fu-horas">{t("Retomar depois de quantas horas sem resposta do cliente")}</Label>
            <Input
              id="fu-horas"
              type="number"
              min={1}
              max={720}
              className="w-28"
              value={c.horas_para_retomar}
              onChange={(e) => setC({ ...c, horas_para_retomar: Number(e.target.value) || 1 })}
            />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="fu-texto">{t("Texto sugerido para retomar")}</Label>
          <Textarea
            id="fu-texto"
            rows={3}
            placeholder={TEXTO_DE_RETOMADA_PADRAO}
            value={c.texto_de_retomada ?? ""}
            onChange={(e) => setC({ ...c, texto_de_retomada: e.target.value })}
          />
          <p className="text-xs text-text-muted">{t("Use {nome} para o primeiro nome do cliente. Quando a auditoria sugere uma mensagem para a conversa, ela aparece no lugar deste texto.")}</p>
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-lg border border-border p-4">
        <h2 className="font-semibold">{t("Leitura da conversa")}</h2>
        <label className="flex items-start gap-2 text-sm">
          <Switch checked={c.leitura_automatica} onCheckedChange={(v) => setC({ ...c, leitura_automatica: v })} />
          <span>
            {t("Ler as mensagens da equipe e mudar a situação sozinho")}
            <br />
            <span className="text-xs text-text-muted">
              {t("Orçamento com R$ vira Orçamento enviado; agendado com data e hora vira Agendou; pagamento confirmado vira Fechou. A marcação feita à mão sempre vale.")}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <Switch checked={c.mover_no_funil} onCheckedChange={(v) => setC({ ...c, mover_no_funil: v })} />
          <span>
            {t("Levar a situação ao negócio no funil")}
            <br />
            <span className="text-xs text-text-muted">
              {t("Agendou move o negócio aberto para a etapa Agendado; Fechou ganha o negócio com o valor; Não fechou o perde com o motivo. As regras de Configurações › Conversões enviam esses passos ao Google Ads e à Meta.")}
            </span>
          </span>
        </label>
      </section>

      <section className="flex flex-col gap-3 rounded-lg border border-border p-4">
        <h2 className="font-semibold">{t("Auditoria do atendimento")}</h2>
        <label className="flex items-start gap-2 text-sm">
          <Switch checked={c.auditoria_ativa} onCheckedChange={(v) => setC({ ...c, auditoria_ativa: v })} />
          <span>
            {t("Auditar as conversas uma vez por semana com o Claude")}
            <br />
            <span className="text-xs text-text-muted">
              {t("Até 40 conversas da semana ganham nota, achados e próxima mensagem sugerida, e a equipe recebe de 3 a 5 sugestões de melhoria. Usa a chave da Anthropic de IA › Provedores; nome e telefone do cliente não vão para a IA.")}
            </span>
          </span>
        </label>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm">
            {t("Dia")}
            <select className={CLASSE_DO_SELECT} value={c.auditoria_dia} onChange={(e) => setC({ ...c, auditoria_dia: Number(e.target.value) })}>
              {DIAS.map((d, i) => (
                <option key={d} value={i + 1}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            {t("Quais conversas")}
            <select
              className={CLASSE_DO_SELECT}
              value={c.auditoria_origens}
              onChange={(e) => setC({ ...c, auditoria_origens: e.target.value as "anuncios" | "todos" })}
            >
              <option value="anuncios">{t("Só as de anúncio e do site")}</option>
              <option value="todos">{t("Todas")}</option>
            </select>
          </label>
        </div>
        {c.ultima_auditoria ? (
          <p className="text-xs text-text-muted">
            {t("Última auditoria")}: {c.ultima_auditoria.split("-").reverse().join("/")}
          </p>
        ) : null}
      </section>

      {!somenteLeitura ? (
        <Button className="self-start" onClick={() => void salvar()}>
          {t("Salvar configuração")}
        </Button>
      ) : null}
    </fieldset>
  );
}
