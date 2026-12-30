"use client";

/**
 * "QUEM ACESSA ESTA CONEXÃO" — permissão por canal e canal privado.
 *
 * Mesmo desenho do "Configurar acesso da IA" (`ChannelAiAccess`): um selo com o
 * estado e um botão que abre o painel lateral. Só administradores. Desenho em
 * docs/specs/permissao-por-canal.md.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

type Estado = "aberta" | "restrita" | "privada";
interface Regra { user_id?: string | null; sector_id?: string | null; can_view: boolean; can_reply: boolean; can_export: boolean }
interface Acesso { estado: Estado; is_private: boolean; integracoes_leem?: boolean; integracoes_enviam?: boolean; regras: Regra[] }
interface Membro { user_id: string; role: string; email: string | null; full_name: string | null; revoked_at: string | null }
interface Setor { id: string; name: string }

const chaveDaRegra = (r: Regra) => (r.user_id ? `p:${r.user_id}` : `s:${r.sector_id}`);

export function ChannelAccess({ channelId }: { channelId: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["channel-access", channelId],
    queryFn: () => apiClient.get<{ data: Acesso }>(`/api/v1/channel-sessions/${channelId}/access`),
    refetchOnWindowFocus: !open,
  });
  const estado = query.data?.data.estado;
  return (
    <div className="flex flex-col items-start gap-2">
      {estado && (
        <Badge variant={estado === "aberta" ? "neutral" : "warning"}>
          {estado === "privada" ? t("Conexão privada") : estado === "restrita" ? t("Acesso restrito") : t("Toda a equipe acessa")}
        </Badge>
      )}
      <Button variant="outline" size="sm" onClick={() => { setOpen(true); void query.refetch(); }}>
        {t("Quem acessa esta conexão")}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="flex w-full flex-col gap-6 overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{t("Quem acessa esta conexão")}</SheetTitle>
            <SheetDescription>{t("Defina quem vê as conversas desta conexão, quem responde e quem exporta.")}</SheetDescription>
          </SheetHeader>
          {query.isFetching ? <p role="status">{t("Carregando…")}</p> : query.isError ? (
            <div className="flex flex-col gap-3" role="alert">
              <p>{t("Não foi possível carregar quem acessa esta conexão.")}</p>
              <Button variant="outline" onClick={() => void query.refetch()}>{t("Tentar novamente")}</Button>
            </div>
          ) : open && query.data ? (
            <FormularioDeAcesso channelId={channelId} inicial={query.data.data} onClose={() => setOpen(false)} />
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function FormularioDeAcesso({ channelId, inicial, onClose }: { channelId: string; inicial: Acesso; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const equipe = useQuery({
    queryKey: ["team"],
    queryFn: () => apiClient.get<{ data: Membro[] }>("/api/v1/team"),
  });
  const setores = useQuery({
    queryKey: ["attendant-sectors"],
    queryFn: () => apiClient.get<{ data: Setor[] }>("/api/v1/attendants/sectors"),
  });
  const [privada, setPrivada] = useState(inicial.is_private);
  const [integracoesLeem, setIntegracoesLeem] = useState(inicial.integracoes_leem === true);
  const [integracoesEnviam, setIntegracoesEnviam] = useState(inicial.integracoes_enviam === true);
  const [regras, setRegras] = useState<Map<string, Regra>>(
    () => new Map(inicial.regras.map((r) => [chaveDaRegra(r), r])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const membros = (equipe.data?.data ?? []).filter((m) => !m.revoked_at && m.role !== "admin");
  const listaDeSetores = setores.data?.data ?? [];

  function alternar(chave: string, base: Regra, campo: "can_view" | "can_reply" | "can_export") {
    setError(null);
    setRegras((atual) => {
      const proximo = new Map(atual);
      const regra = { ...(proximo.get(chave) ?? { ...base, can_view: false, can_reply: false, can_export: false }) };
      regra[campo] = !regra[campo];
      // Responder e exportar exigem ver; tirar o ver tira os outros.
      if (campo === "can_view" && !regra.can_view) { regra.can_reply = false; regra.can_export = false; }
      if (campo !== "can_view" && regra[campo]) regra.can_view = true;
      if (!regra.can_view && !regra.can_reply && !regra.can_export) proximo.delete(chave);
      else proximo.set(chave, regra);
      return proximo;
    });
  }

  async function salvar() {
    setBusy(true);
    setError(null);
    try {
      const corpo = {
        is_private: privada,
        integracoes_leem: privada && integracoesLeem,
        integracoes_enviam: privada && integracoesLeem && integracoesEnviam,
        regras: [...regras.values()].map((r) => ({
          ...(r.user_id ? { user_id: r.user_id } : { sector_id: r.sector_id }),
          can_view: r.can_view, can_reply: r.can_reply, can_export: r.can_export,
        })),
      };
      await apiClient.put(`/api/v1/channel-sessions/${channelId}/access`, corpo);
      await qc.invalidateQueries({ queryKey: ["channel-access", channelId] });
      toast.success(t("Acesso à conexão atualizado."));
      onClose();
    } catch {
      setError(t("Não foi possível salvar. Reabra este painel para conferir quem acessa a conexão."));
    } finally {
      setBusy(false);
    }
  }

  const estadoNovo: Estado = privada ? "privada" : regras.size > 0 ? "restrita" : "aberta";
  const linha = (chave: string, nome: string, detalhe: string | null, base: Regra) => {
    const r = regras.get(chave);
    return (
      <div key={chave} className="flex flex-col gap-2 rounded-md border px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
        <span className="flex flex-col">
          <span>{nome}</span>
          {detalhe && <span className="text-xs text-muted-foreground">{detalhe}</span>}
        </span>
        <span className="flex gap-3">
          {(["can_view", "can_reply", "can_export"] as const).map((campo) => (
            <label key={campo} className="flex cursor-pointer items-center gap-1">
              <input type="checkbox" className="accent-current" disabled={busy}
                checked={Boolean(r?.[campo])} onChange={() => alternar(chave, base, campo)} />
              {campo === "can_view" ? t("Ver") : campo === "can_reply" ? t("Responder") : t("Exportar")}
            </label>
          ))}
        </span>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`privada-${channelId}`}>{t("Conexão privada")}</Label>
          <p className="text-sm text-muted-foreground">
            {t("Só as pessoas marcadas abaixo enxergam esta conexão e as conversas dela. Os administradores também veem, e cada acesso deles fica registrado na auditoria.")}
          </p>
        </div>
        <Switch id={`privada-${channelId}`} checked={privada} disabled={busy} onCheckedChange={(v) => { setPrivada(v); setError(null); }} />
      </div>

      {privada && (
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`integracoes-${channelId}`}>{t("Integrações podem ler esta conexão")}</Label>
            <p className="text-sm text-muted-foreground">
              {t("Libera a leitura das conversas e mensagens para quem usa um token de API desta empresa, como o conector do Claude. Desligado, elas não veem nada desta conexão.")}
            </p>
          </div>
          <Switch id={`integracoes-${channelId}`} checked={integracoesLeem} disabled={busy} onCheckedChange={(v) => { setIntegracoesLeem(v); if (!v) setIntegracoesEnviam(false); setError(null); }} />
        </div>
      )}

      {privada && integracoesLeem && (
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`integracoes-enviam-${channelId}`}>{t("Integrações podem enviar por esta conexão")}</Label>
            <p className="text-sm text-muted-foreground">
              {t("Quem usa um token de API desta empresa com permissão de escrita, como o conector do Claude, passa a enviar mensagens por este número, em seu nome. Vale também com a IA em modo de teste.")}
            </p>
          </div>
          <Switch id={`integracoes-enviam-${channelId}`} checked={integracoesEnviam} disabled={busy} onCheckedChange={(v) => { setIntegracoesEnviam(v); setError(null); }} />
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        {estadoNovo === "aberta"
          ? t("Sem ninguém marcado, toda a equipe acessa esta conexão, como hoje.")
          : estadoNovo === "restrita"
            ? t("Com alguém marcado, gestores e leitores continuam vendo; os atendentes só veem com a marcação.")
            : t("Conexão privada: nem gestores nem leitores veem sem a marcação.")}
      </p>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("Pessoas")}</legend>
        {equipe.isLoading ? <p role="status" className="text-sm">{t("Carregando…")}</p>
          : membros.length === 0 ? <p className="text-sm text-muted-foreground">{t("Nenhuma pessoa na equipe além dos administradores.")}</p>
          : membros.map((m) => linha(`p:${m.user_id}`, rotuloDoMembro(m, t), m.full_name ? m.email : null, { user_id: m.user_id, can_view: false, can_reply: false, can_export: false }))}
      </fieldset>

      {listaDeSetores.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t("Setores")}</legend>
          {listaDeSetores.map((s) => linha(`s:${s.id}`, s.name, null, { sector_id: s.id, can_view: false, can_reply: false, can_export: false }))}
        </fieldset>
      )}

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void salvar()}>{busy ? t("Salvando…") : t("Salvar acesso")}</Button>
        <Button variant="ghost" disabled={busy} onClick={onClose}>{t("Cancelar")}</Button>
      </div>
    </div>
  );
}
