"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { diaDaSemana, FONTE_DO_CRM, totalDoPapel, type Linha, type PapelDaCaixa } from "@/lib/conversas-diarias/regras";
import { horaCurtaNoFuso } from "@/lib/operacao/regras";

import { diaCurto } from "./formato";

/** Um dia por linha, o mais novo em cima. Instagram e observação salvam ao sair do campo. */
export function TabelaDiaria({
  linhas,
  nomes,
  fuso,
}: {
  linhas: Linha[];
  nomes: Record<PapelDaCaixa | "outras", string>;
  fuso: string;
}) {
  const t = useT();
  const temOutras = linhas.some((l) => totalDoPapel(l, null) > 0);
  const numero = (v: number | null) => <TableCell className="text-right tabular-nums">{v ?? "–"}</TableCell>;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("Dia a dia")}</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table data-testid="tabela-diaria">
          <TableHeader>
            <TableRow>
              <TableHead>{t("Dia")}</TableHead>
              <TableHead className="text-right">{t("Conversas")}</TableHead>
              <TableHead className="text-right">{nomes.principal}</TableHead>
              <TableHead className="text-right">{nomes.filipi}</TableHead>
              {temOutras && <TableHead className="text-right">{nomes.outras}</TableHead>}
              <TableHead>Instagram</TableHead>
              <TableHead className="text-right">{t("Leads novos")}</TableHead>
              <TableHead className="text-right">{t("Trocaram de número")}</TableHead>
              <TableHead className="text-right">{t("Aguardando")}</TableHead>
              <TableHead className="text-right">{t("Em follow-up")}</TableHead>
              <TableHead className="text-right">{t("Fechados")}</TableHead>
              <TableHead>{t("Contado às")}</TableHead>
              <TableHead>{t("Observação")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...linhas].reverse().map((l) => (
              <TableRow key={l.dia}>
                <TableCell className="whitespace-nowrap">
                  {diaCurto(l.dia)} <span className="text-text-muted">{t(diaDaSemana(l.dia))}</span>{" "}
                  {l.parcial && <Badge variant="secondary">{t("Parcial")}</Badge>}
                  {l.fonte !== FONTE_DO_CRM && <Badge variant="outline">{l.fonte}</Badge>}
                </TableCell>
                {numero(l.total)}
                {numero(totalDoPapel(l, "principal"))}
                {numero(totalDoPapel(l, "filipi"))}
                {temOutras && numero(totalDoPapel(l, null))}
                <TableCell>
                  <CampoDoDia dia={l.dia} campo="instagram_manual" valor={l.instagram_manual} />
                </TableCell>
                {numero(l.novos_no_dia)}
                {numero(l.trocas_de_numero)}
                {numero(l.aguardando_atendimento)}
                {numero(l.em_followup)}
                {numero(l.fechados)}
                <TableCell className="tabular-nums">{horaCurtaNoFuso(l.calculado_em, fuso)}</TableCell>
                <TableCell>
                  <CampoDoDia dia={l.dia} campo="observacao" valor={l.observacao} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function CampoDoDia({
  dia,
  campo,
  valor,
}: {
  dia: string;
  campo: "instagram_manual" | "observacao";
  valor: string | number | null;
}) {
  const t = useT();
  const router = useRouter();
  const ehNumero = campo === "instagram_manual";
  const [texto, setTexto] = useState(String(valor ?? ""));
  const [salvo, setSalvo] = useState(String(valor ?? ""));

  async function salvar() {
    const limpo = texto.trim();
    if (limpo === salvo) return;
    if (ehNumero && !/^\d{0,5}$/.test(limpo)) {
      setTexto(salvo);
      toast.error(t("Use um número inteiro."));
      return;
    }
    try {
      await apiClient.patch(`/api/v1/conversas-diarias/${dia}`, {
        [campo]: limpo === "" ? null : ehNumero ? Number(limpo) : limpo,
      });
      setSalvo(limpo);
      router.refresh();
    } catch {
      // O texto fica no campo: a pessoa tenta de novo sem redigitar.
      toast.error(t("Não deu para salvar. Tente de novo."));
    }
  }

  return (
    <Input
      value={texto}
      inputMode={ehNumero ? "numeric" : undefined}
      maxLength={ehNumero ? 5 : 1000}
      aria-label={`${ehNumero ? "Instagram" : t("Observação")} ${diaCurto(dia)}`}
      className={`h-8 ${ehNumero ? "w-16 text-right" : "min-w-48"}`}
      onChange={(e) => setTexto(e.target.value)}
      onBlur={() => void salvar()}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}
