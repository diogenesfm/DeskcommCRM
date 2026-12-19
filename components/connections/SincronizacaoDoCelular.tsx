"use client";
/**
 * Coexistência na aba da API Oficial: o andamento dos contatos e do histórico que
 * a Meta manda depois da conexão, e o aviso de quando ela desliga o número.
 * Contrato em `docs/specs/coexistencia-sincronizacao.md`.
 */
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { usePedirSincronizacaoOficial, type OfficialChannelState } from "@/hooks/channels/useOfficialChannel";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { ENDERECO_NAO_REGISTRADO, fraseDaDesconexao } from "@/lib/channels/motivo-desconexao-da-meta";

export function DesconectadoPelaMeta({ desconexao }: { desconexao: OfficialChannelState["desconexao"] }) {
  const t = useT();
  const tag = useTagDeIdioma();
  if (!desconexao) return null;
  return (
    <Card role="alert" className="flex flex-col gap-1 border-destructive/50 p-4" data-testid="desconectado-pela-meta">
      <h2 className="font-medium text-destructive">{t("A Meta desconectou este número")}</h2>
      <p className="text-sm">{t(fraseDaDesconexao(desconexao.motivo))}</p>
      <p className="text-sm text-muted-foreground">
        {t("Nenhuma mensagem entra nem sai até o número ser conectado de novo, aqui nesta página. As conversas já gravadas continuam no CRM.")}
      </p>
      <p className="text-xs text-muted-foreground">{new Date(desconexao.em).toLocaleString(tag)}</p>
    </Card>
  );
}

export function SincronizacaoDoCelular({ estado }: { estado: OfficialChannelState }) {
  const t = useT();
  const tag = useTagDeIdioma();
  const pedir = usePedirSincronizacaoOficial();
  if (!estado.coexistencia || estado.desconexao) return null;

  const s = estado.sincronizacao ?? {};
  const progresso = Math.min(100, Math.max(0, Math.round(Number(s.progresso ?? 0))));
  const mensagens = Number(s.mensagens ?? 0).toLocaleString(tag);
  const faltaPedir = !s.contatos_aceito_em || !s.historico_aceito_em || Boolean(s.contatos_erro || s.historico_erro);
  const explicar = (erro: string) =>
    erro === ENDERECO_NAO_REGISTRADO
      ? t("o endereço do CRM ainda não está registrado na Meta para este número")
      : erro;

  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="sincronizacao-do-celular">
      <div>
        <h2 className="font-medium">{t("Contatos e conversas do celular")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("Depois da conexão, a Meta envia os contatos e até 6 meses de conversas do aplicativo WhatsApp Business. As conversas antigas entram encerradas: não vão para a Fila, não avisam ninguém e a IA não responde a elas.")}
        </p>
      </div>

      <dl className="flex flex-col gap-2 text-sm">
        <div className="flex flex-wrap gap-x-2">
          <dt className="font-medium">{t("Contatos:")}</dt>
          <dd>
            {s.contatos_aceito_em
              ? t("pedido aceito pela Meta")
              : s.contatos_erro
                ? null
                : t("ainda não pedidos")}{" "}
            {s.contatos_erro ? `${t("a Meta não aceitou o pedido:")} ${explicar(s.contatos_erro)}` : null}
          </dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt className="font-medium">{t("Conversas:")}</dt>
          <dd>
            {s.historico_recusado_em
              ? t("no celular, foi escolhido não compartilhar as conversas antigas. As novas chegam normalmente.")
              : s.historico_concluido_em
                ? `${t("importação concluída. Mensagens gravadas:")} ${mensagens}`
                : s.historico_aceito_em
                  ? `${t("recebendo. Mensagens gravadas:")} ${mensagens} (${progresso}%)`
                  : s.historico_erro
                    ? null
                    : t("ainda não pedidas")}{" "}
            {s.historico_erro ? `${t("a Meta não aceitou o pedido:")} ${explicar(s.historico_erro)}` : null}
          </dd>
        </div>
      </dl>

      {s.historico_aceito_em && !s.historico_concluido_em && !s.historico_recusado_em ? (
        <progress className="h-1.5 w-full" max={100} value={progresso} aria-label={t("Andamento da importação")} />
      ) : null}

      {faltaPedir ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-muted-foreground">
            {t("A Meta só aceita este pedido nas 24 horas depois da conexão. Passado o prazo, é preciso desconectar o número no celular e conectar de novo.")}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => pedir.mutate()}
            disabled={pedir.isPending}
            data-testid="pedir-sincronizacao"
          >
            {pedir.isPending ? t("Pedindo…") : t("Pedir de novo")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
