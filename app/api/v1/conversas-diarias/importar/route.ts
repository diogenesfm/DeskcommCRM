import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversas-diarias/importar — grava os dias do CRM antigo (admin).
 *
 * Corpo: `{ csv }`, o mesmo formato da exportação. Só entra dia anterior à
 * primeira conversa deste CRM: dali em diante quem conta é ele. Importar de novo
 * corrige o que foi importado e preserva a observação.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { lerCaixas, lerContexto, primeiroDia } from "@/lib/conversas-diarias/calculo";
import { FONTE_IMPORTADA, lerCsv, papelDaCaixa, type Caixa } from "@/lib/conversas-diarias/regras";
import { autorizar, falhou, lerCorpo } from "@/lib/conversas-diarias/rota";
import { instanteDe } from "@/lib/agenda/fuso";
import { diaNoFuso } from "@/lib/operacao/regras";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({ csv: z.string().min(1).max(1_000_000) }).strict();

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const a = await autorizar("admin");
  if (!a.ok) return a.resposta;
  const corpo = await lerCorpo(req, corpoSchema, a);
  if (!corpo.ok) return corpo.resposta;
  try {
    const admin = createAdminClient();
    const ctx = await lerContexto(admin, a.orgId);
    const lido = lerCsv(corpo.dados.csv, diaNoFuso(new Date(), ctx.fuso));
    if (!lido.ok) {
      return fail("validation_failed", a.t("O arquivo tem erros e nada foi importado."), 422, {
        requestId: a.requestId,
        details: lido.erros,
      });
    }
    const [inicio, caixas] = await Promise.all([primeiroDia(admin, ctx), lerCaixas(admin, a.orgId)]);
    const nomeDo = (papel: "principal" | "filipi", padrao: string) =>
      caixas.find((c) => papelDaCaixa(c, ctx.config) === papel)?.nome ?? padrao;
    const nomes = { principal: nomeDo("principal", "Principal"), filipi: nomeDo("filipi", "Filipi") };

    const entram = lido.dias.filter((d) => !inicio || d.dia < inicio);
    const linhas = entram.map((d) => {
      const por_caixa: Caixa[] = (["principal", "filipi"] as const).map((papel) => ({
        id: null,
        nome: nomes[papel],
        papel,
        total: d[papel],
      }));
      // O que o total tem além das duas colunas não some.
      const outras = d.total - d.principal - d.filipi;
      if (outras > 0) por_caixa.push({ id: null, nome: "Outras", papel: null, total: outras });
      const [ano, mes, dia] = d.dia.split("-").map(Number) as [number, number, number];
      const [hora, minuto] = (d.hora ?? "20:00").split(":").map(Number) as [number, number];
      return {
        organization_id: a.orgId,
        dia: d.dia,
        total: d.total,
        por_caixa,
        novos_no_dia: d.novos_no_dia,
        aguardando_atendimento: d.aguardando_atendimento,
        em_followup: d.em_followup,
        fechados: d.fechados,
        instagram_manual: d.instagram,
        calculado_em: instanteDe({ ano, mes, dia, hora, minuto }, ctx.fuso).toISOString(),
        parcial: d.parcial,
        fonte: FONTE_IMPORTADA,
        updated_at: new Date().toISOString(),
      };
    });
    if (linhas.length) {
      const { error } = await admin.from("conversas_diarias").upsert(linhas, { onConflict: "organization_id,dia" });
      if (error) throw new Error(error.message);
      void audit({
        action: "conversas_diarias.importadas",
        organizationId: a.orgId,
        actorUserId: a.userId,
        resourceType: "conversas_diarias",
        requestId: a.requestId,
        metadata: { importados: linhas.length, ignorados: lido.dias.length - linhas.length },
      });
    }
    return ok({ importados: linhas.length, ignorados: lido.dias.length - linhas.length }, { requestId: a.requestId });
  } catch (err) {
    return falhou(a, "importar", err);
  }
}
