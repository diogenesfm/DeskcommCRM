"use client";
/** Os prazos e os textos do follow-up com sequência, na aba Configurar. */
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import type { ConfigDaApi } from "./api";

export function ConfigDaSequencia({ c, setC }: { c: ConfigDaApi; setC: (c: ConfigDaApi) => void }) {
  const t = useT();
  const horas = c.sequencia_horas;
  const textos = horas.map((_, i) => c.sequencia_textos[i] ?? "");
  const gravar = (h: number[], tx: string[]) => setC({ ...c, sequencia_horas: h, sequencia_textos: tx });
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <h2 className="font-semibold">{t("Follow-up com sequência")}</h2>
      <p className="text-xs text-text-muted">
        {t("O botão Preparar follow-up cria estas mensagens de uma vez. Cada uma aparece na lista quando vence, e só sai quando alguém clica em Enviar. Prazo fora do horário comercial passa para a abertura seguinte.")}
      </p>
      <label className="flex items-start gap-2 text-sm">
        <Switch checked={c.sequencia_com_ia} onCheckedChange={(v) => setC({ ...c, sequencia_com_ia: v })} />
        <span>
          {t("Escrever as mensagens com a IA")}
          <br />
          <span className="text-xs text-text-muted">
            {t("A IA usa o playbook e a conversa, sem nome nem telefone do cliente. Desligada, valem os textos abaixo.")}
          </span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <Switch checked={c.preparar_sozinho} onCheckedChange={(v) => setC({ ...c, preparar_sozinho: v })} />
        <span>
          {t("Preparar sozinho para quem recebeu orçamento e parou de responder")}
          <br />
          <span className="text-xs text-text-muted">{t("Até 20 conversas por dia. O envio continua manual.")}</span>
        </span>
      </label>
      <ol className="flex flex-col gap-3">
        {horas.map((h, i) => (
          <li key={i} className="flex flex-col gap-2 rounded-md border border-border p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-2">
                {t("Mensagem")} {i + 1}: {t("depois de")}
                <Input
                  type="number"
                  min={1}
                  max={8760}
                  className="w-24"
                  value={h}
                  onChange={(e) => gravar(horas.map((v, j) => (j === i ? Number(e.target.value) || 1 : v)), textos)}
                />
                {t("horas sem resposta")}
              </label>
              {horas.length > 1 ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => gravar(horas.filter((_, j) => j !== i), textos.filter((_, j) => j !== i))}>
                  {t("Tirar")}
                </Button>
              ) : null}
            </div>
            {!c.sequencia_com_ia ? (
              <Textarea
                rows={2}
                maxLength={1000}
                aria-label={`${t("Texto da mensagem")} ${i + 1}`}
                placeholder={t("Use {nome} para o primeiro nome do cliente. Em branco, esta mensagem não é criada.")}
                value={textos[i]}
                onChange={(e) => gravar(horas, textos.map((v, j) => (j === i ? e.target.value : v)))}
              />
            ) : null}
          </li>
        ))}
      </ol>
      {horas.length < 6 ? (
        <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => gravar([...horas, Math.min(8760, (horas.at(-1) ?? 24) * 2)], [...textos, ""])}>
          {t("Acrescentar mensagem")}
        </Button>
      ) : null}
    </section>
  );
}
