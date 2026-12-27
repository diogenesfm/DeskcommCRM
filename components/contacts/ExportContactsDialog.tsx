"use client";
/**
 * Exportar contatos: todos, o que está filtrado na tela ou um recorte escolhido
 * aqui. A janela mostra a empresa e quantos contatos vão sair antes de baixar.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { EmpresaDaJanela } from "@/components/shell/EmpresaDaJanela";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useContactTagVocabulary } from "@/hooks/contacts/useContactTagVocabulary";
import { useT } from "@/hooks/i18n/useT";
import { useTeamMembers } from "@/hooks/team/useTeamMembers";
import { apiClient } from "@/lib/api/client";
import { HEADER_ORG_DA_ABA, orgDaAba } from "@/lib/auth/org-da-aba";
import { CATEGORIAS, ROTULO_DA_CATEGORIA, type Categoria } from "@/lib/contacts/categorias";
import { queryDaExportacao, type FiltrosDaTela, type FormatoDeExport } from "@/lib/contacts/exportar";

type Recorte = "todos" | "filtrado" | "escolher";

const CAMPO = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

interface Props {
  open: boolean;
  onOpenChange: (aberto: boolean) => void;
  origens: readonly { value: string | undefined; label: string }[];
  /** `null` quando a lista está sem filtro: a opção não aparece. */
  filtroDaTela: FiltrosDaTela | null;
}

export function ExportContactsDialog(props: Props) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {/* Monta a cada abertura: a janela sempre começa do zero. */}
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        {props.open && <Conteudo {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function Conteudo({ onOpenChange, origens, filtroDaTela }: Props) {
  const t = useT();
  const empresa = useActiveOrg();
  const conexoes = useChannelSessions();
  const equipe = useTeamMembers();
  const etiquetas = useContactTagVocabulary(empresa?.orgId ?? null);
  const [recorte, setRecorte] = useState<Recorte>(filtroDaTela ? "filtrado" : "todos");
  const [formato, setFormato] = useState<FormatoDeExport>("csv");
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [etiqueta, setEtiqueta] = useState("");
  const [origem, setOrigem] = useState("");
  const [conexao, setConexao] = useState("");
  const [responsavel, setResponsavel] = useState("");
  const [bloqueados, setBloqueados] = useState("");
  const [baixando, setBaixando] = useState(false);

  const filtros: FiltrosDaTela =
    recorte === "filtrado" && filtroDaTela
      ? filtroDaTela
      : recorte === "escolher"
        ? {
            categorias,
            tags: etiqueta ? [etiqueta] : [],
            source: origem || undefined,
            conexao: conexao || undefined,
            responsavel: responsavel || undefined,
            bloqueados: bloqueados === "yes" || bloqueados === "no" ? bloqueados : undefined,
          }
        : {};
  const query = queryDaExportacao(formato, filtros);

  const contagem = useQuery({
    queryKey: ["contacts", "export", "total", empresa?.orgId, query],
    queryFn: async () =>
      (await apiClient.get<{ data: { total: number; teto: number } }>(`/api/v1/contacts/export?${query}&contar=1`)).data,
    staleTime: 0,
  });
  const total = contagem.data?.total;
  const teto = contagem.data?.teto ?? 0;

  async function baixar() {
    setBaixando(true);
    try {
      const aba = orgDaAba();
      // `fetch`, e não navegação: só assim a empresa desta aba vai junto, e a
      // base de outra empresa não desce por engano.
      const resposta = await fetch(`/api/v1/contacts/export?${query}`, {
        headers: aba?.orgId ? { [HEADER_ORG_DA_ABA]: aba.orgId } : {},
      });
      if (!resposta.ok) {
        const corpo = (await resposta.json().catch(() => null)) as { error?: { message?: string } } | null;
        toast.error(t(corpo?.error?.message ?? "Não foi possível exportar os contatos."));
        return;
      }
      const nome =
        /filename="([^"]+)"/.exec(resposta.headers.get("content-disposition") ?? "")?.[1] ?? `contatos.${formato}`;
      const endereco = URL.createObjectURL(await resposta.blob());
      const link = document.createElement("a");
      link.href = endereco;
      link.download = nome;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(endereco);
      toast.success(t("Arquivo baixado."));
      onOpenChange(false);
    } catch {
      toast.error(t("Não foi possível exportar os contatos."));
    } finally {
      setBaixando(false);
    }
  }

  const recortes: { valor: Recorte; rotulo: string }[] = [
    { valor: "todos", rotulo: t("Todos os contatos") },
    ...(filtroDaTela ? [{ valor: "filtrado" as const, rotulo: t("O que está filtrado na lista") }] : []),
    { valor: "escolher", rotulo: t("Escolher por categoria e outros filtros") },
  ];

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("Exportar contatos")}</DialogTitle>
        <DialogDescription>
          {t("Contatos marcados como pessoais ficam de fora. A exportação fica registrada na auditoria.")}
        </DialogDescription>
        <EmpresaDaJanela />
      </DialogHeader>

      <div className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t("Quais contatos")}</legend>
          {recortes.map((r) => (
            <label key={r.valor} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="recorte"
                value={r.valor}
                checked={recorte === r.valor}
                onChange={() => setRecorte(r.valor)}
              />
              {r.rotulo}
            </label>
          ))}
        </fieldset>

        {recorte === "escolher" && (
          <div className="flex flex-col gap-3 rounded-md border border-border p-3">
            <fieldset className="flex flex-wrap gap-3">
              <legend className="mb-1 text-sm font-medium">{t("Categoria")}</legend>
              {CATEGORIAS.map((c) => (
                <label key={c} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={categorias.includes(c)}
                    onChange={(e) =>
                      setCategorias((atual) => (e.target.checked ? [...atual, c] : atual.filter((x) => x !== c)))
                    }
                  />
                  {t(ROTULO_DA_CATEGORIA[c])}
                </label>
              ))}
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              <Escolha
                id="exportar-etiqueta"
                rotulo={t("Etiqueta")}
                todas={t("Todas")}
                valor={etiqueta}
                aoMudar={setEtiqueta}
                opcoes={(etiquetas.data ?? []).map((e) => ({ valor: e, rotulo: e }))}
              />
              <Escolha
                id="exportar-origem"
                rotulo={t("Origem")}
                todas={t("Todas")}
                valor={origem}
                aoMudar={setOrigem}
                opcoes={origens.flatMap((o) => (o.value ? [{ valor: o.value, rotulo: t(o.label) }] : []))}
              />
              <Escolha
                id="exportar-conexao"
                rotulo={t("Conexão")}
                todas={t("Todas")}
                valor={conexao}
                aoMudar={setConexao}
                opcoes={(conexoes.data ?? []).map((c) => ({ valor: c.id, rotulo: channelLabel(c, t) }))}
              />
              <Escolha
                id="exportar-responsavel"
                rotulo={t("Responsável")}
                todas={t("Todos")}
                valor={responsavel}
                aoMudar={setResponsavel}
                opcoes={(equipe.data?.data ?? [])
                  .filter((m) => !m.revoked_at)
                  .map((m) => ({ valor: m.user_id, rotulo: m.full_name || m.email || m.user_id }))}
              />
              <Escolha
                id="exportar-bloqueados"
                rotulo={t("Bloqueados")}
                todas={t("Todos")}
                valor={bloqueados}
                aoMudar={setBloqueados}
                opcoes={[
                  { valor: "yes", rotulo: t("Só bloqueados") },
                  { valor: "no", rotulo: t("Só não bloqueados") },
                ]}
              />
            </div>
          </div>
        )}

        <fieldset className="flex flex-wrap gap-4">
          <legend className="mb-1 text-sm font-medium">{t("Formato")}</legend>
          {(
            [
              ["csv", t("Planilha (CSV)")],
              ["vcf", t("Agenda do celular (vCard)")],
            ] as const
          ).map(([valor, rotulo]) => (
            <label key={valor} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="formato"
                value={valor}
                checked={formato === valor}
                onChange={() => setFormato(valor)}
              />
              {rotulo}
            </label>
          ))}
        </fieldset>

        <p className="text-sm" role="status" data-testid="total-a-exportar">
          {contagem.isError
            ? t("Não consegui contar os contatos.")
            : total === undefined
              ? t("Contando…")
              : `${t("Contatos no arquivo:")} ${Math.min(total, teto).toLocaleString("pt-BR")}`}
          {total !== undefined && total > teto && (
            <span className="block text-muted-foreground">
              {t("O arquivo tem um limite. Escolha um filtro para exportar o restante. Total encontrado:")}{" "}
              {total.toLocaleString("pt-BR")}
            </span>
          )}
        </p>
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={baixando}>
          {t("Cancelar")}
        </Button>
        <Button type="button" onClick={() => void baixar()} disabled={baixando || total === 0}>
          {baixando ? t("Exportando…") : t("Exportar")}
        </Button>
      </DialogFooter>
    </>
  );
}

function Escolha({
  id,
  rotulo,
  todas,
  valor,
  aoMudar,
  opcoes,
}: {
  id: string;
  rotulo: string;
  todas: string;
  valor: string;
  aoMudar: (valor: string) => void;
  opcoes: { valor: string; rotulo: string }[];
}) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <select id={id} className={CAMPO} value={valor} onChange={(e) => aoMudar(e.target.value)}>
        <option value="">{todas}</option>
        {opcoes.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.rotulo}
          </option>
        ))}
      </select>
    </div>
  );
}
