"use client";
/** A lista de renovações: filtros, situação, correção do telefone e do vencimento, e a mensagem pronta. */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useConversaNovaComEscolhaDeCanal } from "@/components/channels/SeletorDeCanalParaConversa";
import { ImportarVendas } from "@/components/renovacoes/ImportarVendas";
import { NovaVenda } from "@/components/renovacoes/NovaVenda";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { usePodeGerenciar } from "@/hooks/auth/usePermissao";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import type { FiltroDeRenovacao, RenovacaoDaLista, SituacaoDaRenovacao } from "@/lib/renovacoes/lista";
import { ChatCircle, PencilSimple } from "@/lib/ui/icons";

const FILTROS: { id: FiltroDeRenovacao; rotulo: string }[] = [
  { id: "vencidas", rotulo: "Vencidas" },
  { id: "30", rotulo: "Próximos 30 dias" },
  { id: "60", rotulo: "60 dias" },
  { id: "90", rotulo: "90 dias" },
  { id: "sem_numero", rotulo: "Sem telefone" },
  { id: "a_conferir", rotulo: "Prazo a conferir" },
  { id: "encerradas", rotulo: "Encerradas" },
  { id: "todas", rotulo: "Todas" },
];
const SITUACOES: { id: SituacaoDaRenovacao; rotulo: string }[] = [
  { id: "ativa", rotulo: "A avisar" },
  { id: "avisada", rotulo: "Avisado" },
  { id: "renovada", rotulo: "Renovou" },
  { id: "nao_renovou", rotulo: "Não renovou" },
];
const CAMPO = "h-9 rounded-md border border-border bg-background px-2 text-sm";
const dataBr = (iso: string) => iso.split("-").reverse().join("/");

interface Resposta {
  data: { linhas: RenovacaoDaLista[]; total: number; contagem: Record<FiltroDeRenovacao, number> };
}

function Corrigir({ venda, aoFechar, aoSalvar }: { venda: RenovacaoDaLista; aoFechar: () => void; aoSalvar: (v: Record<string, unknown>) => Promise<boolean> }) {
  const t = useT();
  const [telefone, setTelefone] = useState(venda.telefone ? (phoneForDisplay(venda.telefone) ?? "") : "");
  const [vence, setVence] = useState(venda.vence_em);
  const [observacao, setObservacao] = useState(venda.observacao ?? "");
  const [salvando, setSalvando] = useState(false);
  return (
    <Dialog open onOpenChange={(aberto) => !aberto && aoFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{venda.nome}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setSalvando(true);
            void aoSalvar({ telefone: telefone.trim() || null, vence_em: vence, observacao: observacao.trim() || null }).then((ok) => (ok ? aoFechar() : setSalvando(false)));
          }}
        >
          <Label className="flex flex-col gap-1">{t("Telefone")}<Input inputMode="tel" maxLength={40} value={telefone} onChange={(e) => setTelefone(e.target.value)} /></Label>
          <Label className="flex flex-col gap-1">{t("Vence em")}<Input type="date" required min={venda.comprado_em} value={vence} onChange={(e) => setVence(e.target.value)} /></Label>
          <Label className="flex flex-col gap-1">{t("Observação")}<Textarea maxLength={1000} value={observacao} onChange={(e) => setObservacao(e.target.value)} /></Label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={aoFechar}>{t("Cancelar")}</Button>
            <Button type="submit" disabled={salvando}>{t("Salvar")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PainelDeRenovacoes() {
  const t = useT();
  const tag = useTagDeIdioma();
  const router = useRouter();
  const qc = useQueryClient();
  const orgId = useAuth().activeOrg?.orgId;
  const podeGerenciar = usePodeGerenciar("/app/renovacoes");
  const [filtro, setFiltro] = useState<FiltroDeRenovacao>("30");
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<"importar" | "nova" | null>(null);
  const [corrigindo, setCorrigindo] = useState<RenovacaoDaLista | null>(null);
  // Ref, e não estado: `aoAbrir` roda no mesmo clique que escolhe a venda.
  const preparando = useRef<string | null>(null);

  const consulta = useQuery({
    queryKey: ["renovacoes", orgId, filtro, busca.trim()],
    queryFn: () => apiClient.get<Resposta>(`/api/v1/renovacoes?${new URLSearchParams({ filtro, busca: busca.trim() })}`),
    placeholderData: keepPreviousData,
  });
  const dados = consulta.data?.data;
  const atualizar = () => qc.invalidateQueries({ queryKey: ["renovacoes"] });

  const { iniciarConversa, abrindo, seletor } = useConversaNovaComEscolhaDeCanal({
    aoAbrir: async (conversationId) => {
      if (!preparando.current) return;
      const { data } = await apiClient.post<{ data: { url: string } }>(`/api/v1/renovacoes/${preparando.current}/mensagem`, { conversation_id: conversationId });
      void atualizar();
      router.push(data.url);
    },
  });

  async function mudar(id: string, campos: Record<string, unknown>): Promise<boolean> {
    try {
      await apiClient.patch(`/api/v1/renovacoes/${id}`, campos);
      await atualizar();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Não foi possível salvar."));
      return false;
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("Filtros")}>
          {FILTROS.map((f) => (
            <Button key={f.id} size="sm" variant={filtro === f.id ? "default" : "outline"} aria-pressed={filtro === f.id} onClick={() => setFiltro(f.id)}>
              {t(f.rotulo)}
              {dados ? ` (${dados.contagem[f.id]})` : ""}
            </Button>
          ))}
        </div>
        <Input className="max-w-xs" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={t("Buscar cliente ou produto")} aria-label={t("Buscar cliente ou produto")} />
        {podeGerenciar && (
          <div className="ml-auto flex gap-2">
            <Button variant="outline" onClick={() => setAberto("nova")}>{t("Nova venda")}</Button>
            <Button onClick={() => setAberto("importar")}>{t("Importar planilha")}</Button>
          </div>
        )}
      </div>

      {consulta.isError && <p role="alert" className="text-sm text-destructive">{t("Não foi possível carregar as renovações.")}</p>}
      {dados && dados.contagem.todas === 0 && <p className="text-sm text-muted-foreground">{t("Nenhuma venda ainda. Importe a planilha para começar.")}</p>}
      {dados && dados.contagem.todas > 0 && dados.linhas.length === 0 && <p className="text-sm text-muted-foreground">{t("Nenhuma venda neste filtro.")}</p>}

      <ul className="flex flex-col gap-2">
        {dados?.linhas.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
            <div className="min-w-0 flex-1 basis-64">
              <p className="truncate font-medium">{v.nome}</p>
              <p className="text-sm text-muted-foreground wrap-anywhere">
                {v.quantidade > 1 ? `${v.quantidade}× ` : ""}{v.produto}{v.equipamento ? ` · ${v.equipamento}` : ""}
              </p>
              <p className="text-sm text-muted-foreground">{v.telefone ? phoneForDisplay(v.telefone) : t("Sem telefone")}{v.observacao ? ` · ${v.observacao}` : ""}</p>
            </div>
            <div className="flex flex-col items-start gap-1 text-sm">
              <span>{t("Vence em {data}").replace("{data}", dataBr(v.vence_em))}</span>
              {v.comprou_de_novo_em ? (
                <Badge variant="success">{t("Comprou de novo em {data}").replace("{data}", dataBr(v.comprou_de_novo_em))}</Badge>
              ) : (
                <Badge variant={v.dias < 0 ? "error" : v.dias <= 30 ? "warning" : "neutral"}>
                  {v.dias === 0
                    ? t("Vence hoje")
                    : v.dias < 0
                      ? t("Venceu há {n} dias").replace("{n}", String(-v.dias))
                      : t("Faltam {n} dias").replace("{n}", String(v.dias))}
                </Badge>
              )}
              {v.prazo_estimado && <span className="text-xs text-muted-foreground">{t("Prazo de 1 ano presumido: confira")}</span>}
              {v.preparada_em && <span className="text-xs text-muted-foreground">{t("Mensagem preparada em {data}").replace("{data}", new Date(v.preparada_em).toLocaleDateString(tag))}</span>}
            </div>
            {podeGerenciar && (
              <div className="flex items-center gap-2">
                <select className={CAMPO} aria-label={t("Situação")} value={v.situacao} onChange={(e) => void mudar(v.id, { situacao: e.target.value })}>
                  {SITUACOES.map((s) => (
                    <option key={s.id} value={s.id}>{t(s.rotulo)}</option>
                  ))}
                </select>
                <Button size="icon" variant="ghost" aria-label={t("Corrigir")} onClick={() => setCorrigindo(v)}><PencilSimple size={16} aria-hidden /></Button>
                <Button
                  size="sm"
                  disabled={abrindo || (!v.telefone && !v.contact_id)}
                  onClick={() => {
                    preparando.current = v.id;
                    void iniciarConversa(v.contact_id ? { contact_id: v.contact_id } : { phone_number: v.telefone!, name: v.nome });
                  }}
                >
                  <ChatCircle size={16} aria-hidden /> {t("Preparar mensagem")}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {dados && dados.total > dados.linhas.length && (
        <p className="text-sm text-muted-foreground">{t("Mostrando {n} de {total}. Use a busca para achar as outras.").replace("{n}", String(dados.linhas.length)).replace("{total}", String(dados.total))}</p>
      )}

      {aberto === "importar" && <ImportarVendas aoFechar={() => setAberto(null)} aoImportar={() => { setAberto(null); void atualizar(); }} />}
      {aberto === "nova" && <NovaVenda aoFechar={() => setAberto(null)} aoSalvar={() => { setAberto(null); void atualizar(); }} />}
      {corrigindo && <Corrigir venda={corrigindo} aoFechar={() => setCorrigindo(null)} aoSalvar={(c) => mudar(corrigindo.id, c)} />}
      {seletor}
    </div>
  );
}
