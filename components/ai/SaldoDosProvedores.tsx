"use client";

/**
 * Saldo de cada provedor de IA, estimado: o que o administrador informou menos o
 * que o CRM gastou desde então. A conta mora em `lib/ai/saldo/calculo.ts`.
 *
 * O cartão só informa: quem para a IA por gasto é o orçamento, logo abaixo.
 */
import { useId, useState, type FormEvent } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useRegistrarSaldo, useSaldoDosProvedores } from "@/hooks/ai/useSaldoDosProvedores";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { rotuloDoProvedor } from "@/lib/ai/pontos/provedores";
import { emDolar, type SaldoDoProvedor } from "@/lib/ai/saldo/calculo";
import { parseReaisToCents } from "@/lib/money";

function dolar(cents: number, casas = 2): string {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: casas,
  });
}

/** "5,43" ou "5.43" → 5.43. Nulo quando não é cotação que se possa usar. */
export function lerCotacao(texto: string): number | null {
  const n = Number(texto.trim().replace(",", "."));
  return texto.trim() !== "" && Number.isFinite(n) && n >= 0.01 && n <= 1000 ? n : null;
}

export function SaldoDosProvedores({ isAdmin }: { isAdmin: boolean }) {
  const t = useT();
  const q = useSaldoDosProvedores();

  if (q.isLoading) return <Skeleton className="h-40 w-full" />;
  if (q.isError || !q.data) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-sm text-muted-foreground">{t("Não consegui ler o saldo dos provedores.")}</p>
        <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
          {t("Tentar de novo")}
        </Button>
      </Card>
    );
  }
  if (q.data.length === 0) return null;

  return (
    <section aria-label={t("Saldo dos provedores")} className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold tracking-tight">{t("Saldo dos provedores")}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t(
            "Estimativa: o saldo que você informou menos o que o CRM gastou desde então. O uso da chave fora do CRM não aparece aqui.",
          )}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {q.data.map((s) => (
          <CartaoDeSaldo key={s.provider} saldo={s} isAdmin={isAdmin} />
        ))}
      </div>
    </section>
  );
}

function CartaoDeSaldo({ saldo: s, isAdmin }: { saldo: SaldoDoProvedor; isAdmin: boolean }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const nome = t(rotuloDoProvedor(s.provider) ?? s.provider);
  const lido = s.fonte === "provedor" && s.saldo_cents !== null;
  const informado = !lido && s.saldo_cents !== null && s.total_cents !== null;
  const pct = informado && s.total_cents ? Math.min(100, (s.saldo_cents! / s.total_cents) * 100) : 0;
  const borda =
    s.situacao === "acabou" ? "border-destructive/60" : s.situacao === "baixo" ? "border-amber-500/60" : "";
  const barra =
    s.situacao === "acabou" ? "bg-destructive" : s.situacao === "baixo" ? "bg-amber-500" : "bg-primary";

  return (
    <Card className={`flex flex-col gap-3 p-4 ${borda}`} data-testid={`saldo-${s.provider}`} data-situacao={s.situacao}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{nome}</h3>
        {s.situacao === "acabou" && <Badge variant="destructive">{t("Sem saldo")}</Badge>}
        {s.situacao === "baixo" && <Badge variant="secondary">{t("Saldo baixo")}</Badge>}
      </div>

      {lido ? (
        <>
          <p className="text-sm">
            <strong className="text-2xl font-semibold tracking-tight">{dolar(s.saldo_cents!, 4)}</strong>{" "}
            {t("na conta")}
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <RitmoEDuracao saldo={s} />
          </dl>
          <p className="text-xs text-muted-foreground">{t("Lido direto na conta do provedor.")}</p>
        </>
      ) : informado ? (
        <>
          <p className="text-sm">
            <strong className="text-2xl font-semibold tracking-tight">{dolar(s.saldo_cents!, 4)}</strong>{" "}
            {t("restantes de")} {dolar(s.total_cents!)}
          </p>
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label={`${t("Saldo restante")}: ${nome}`}
            aria-valuenow={Math.round(pct)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className={`h-full ${barra}`} style={{ width: `${pct}%` }} />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("Gasto desde")} {new Date(s.informado_em!).toLocaleDateString(idioma)}</dt>
            <dd className="text-right">{dolar(s.gasto_desde_cents, 4)}</dd>
            <RitmoEDuracao saldo={s} />
          </dl>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("Saldo ainda não informado. Gasto pelo CRM nos últimos 30 dias:")} {dolar(s.gasto_30d_cents)}
        </p>
      )}

      {s.recusado_por_credito && (
        <p className="text-xs text-destructive">
          {t("O provedor recusou a última chamada por falta de crédito. Este aviso some quando a próxima der certo.")}
        </p>
      )}
      {s.pede_correcao && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {t("A estimativa se afastou do real. Veja o saldo no site do provedor e corrija aqui.")}
        </p>
      )}
      {s.chamadas_sem_custo > 0 && (
        <p className="text-xs text-muted-foreground">
          {s.chamadas_sem_custo.toLocaleString(idioma)}{" "}
          {t("chamadas ficaram fora da conta porque o CRM não sabe o preço do modelo.")}
        </p>
      )}

      {isAdmin && !lido && (
        <div className="mt-auto flex flex-wrap gap-2">
          {informado && <DialogoDeSaldo provider={s.provider} nome={nome} tipo="recarga" titulo={t("Registrar recarga")} />}
          <DialogoDeSaldo
            provider={s.provider}
            nome={nome}
            tipo="saldo"
            titulo={informado ? t("Corrigir saldo") : t("Informar saldo atual")}
          />
        </div>
      )}
    </Card>
  );
}

function RitmoEDuracao({ saldo: s }: { saldo: SaldoDoProvedor }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  return (
    <>
      <dt className="text-muted-foreground">{t("Ritmo")}</dt>
      <dd className="text-right">
        {s.ritmo_diario_cents > 0 ? `${dolar(s.ritmo_diario_cents, 4)} ${t("por dia")}` : t("sem gasto nos últimos 7 dias")}
      </dd>
      {s.dias_restantes !== null && (
        <>
          <dt className="text-muted-foreground">{t("Deve durar")}</dt>
          <dd className="text-right font-medium">
            {s.dias_restantes < 1
              ? t("menos de 1 dia")
              : `${s.dias_restantes.toLocaleString(idioma)} ${s.dias_restantes === 1 ? t("dia") : t("dias")}`}
          </dd>
        </>
      )}
    </>
  );
}

function DialogoDeSaldo({
  provider,
  nome,
  tipo,
  titulo,
}: {
  provider: string;
  nome: string;
  tipo: "saldo" | "recarga";
  titulo: string;
}) {
  const t = useT();
  const id = useId();
  const registrar = useRegistrarSaldo();
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState("");
  const [moeda, setMoeda] = useState<"USD" | "BRL">("USD");
  const [cotacaoTexto, setCotacaoTexto] = useState("");

  const cents = parseReaisToCents(valor);
  const cotacao = moeda === "BRL" ? lerCotacao(cotacaoTexto) : null;
  const valido = cents !== null && (tipo === "saldo" || cents > 0) && (moeda === "USD" || cotacao !== null);

  function mudarAberto(v: boolean) {
    setAberto(v);
    if (v) {
      setValor("");
      setMoeda("USD");
      setCotacaoTexto("");
    }
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (!valido || registrar.isPending) return;
    registrar.mutate(
      { provider, tipo, valor_cents: cents, currency: moeda, ...(cotacao !== null ? { cotacao } : {}) },
      { onSuccess: () => setAberto(false) },
    );
  }

  return (
    <Dialog open={aberto} onOpenChange={mudarAberto}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          {titulo}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {titulo} · {nome}
          </DialogTitle>
          <DialogDescription>
            {tipo === "saldo"
              ? t("Digite o saldo que o site do provedor mostra agora. A conta recomeça a partir deste valor.")
              : t("Digite o crédito que entrou na conta do provedor. Ele soma ao saldo atual.")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={enviar} className="space-y-4">
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-valor`}>{t("Valor")}</Label>
              <Input
                id={`${id}-valor`}
                inputMode="decimal"
                autoComplete="off"
                placeholder="10,00"
                value={valor}
                onChange={(e) => setValor(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-moeda`}>{t("Moeda")}</Label>
              <Select value={moeda} onValueChange={(v) => setMoeda(v as "USD" | "BRL")}>
                <SelectTrigger id={`${id}-moeda`} className="w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="USD">US$</SelectItem>
                  <SelectItem value="BRL">R$</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {moeda === "BRL" && (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-cotacao`}>{t("Quanto custa US$ 1,00 em reais")}</Label>
              <Input
                id={`${id}-cotacao`}
                inputMode="decimal"
                autoComplete="off"
                value={cotacaoTexto}
                onChange={(e) => setCotacaoTexto(e.target.value)}
              />
            </div>
          )}
          {valido && (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {t("Vai entrar como")} {dolar(emDolar({ valor_cents: cents, currency: moeda, cotacao: cotacao ?? undefined }))}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={!valido || registrar.isPending}>
              {registrar.isPending ? t("Salvando…") : t("Salvar")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
