/**
 * GET /api/v1/conversas-diarias/lista?dia=&tipo=novos|trocas|aguardando — quem
 * está por trás do número do dia, com o link da conversa (manager+).
 *
 * Lê a mesma função que soma o dia, então a lista e o número não divergem.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { lerCaixas, lerContexto } from "@/lib/conversas-diarias/calculo";
import { autorizar, falhou } from "@/lib/conversas-diarias/rota";
import { diaValido, limitesDoDia } from "@/lib/operacao/regras";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  dia: z.string().refine(diaValido),
  tipo: z.enum(["novos", "trocas", "aguardando"]),
});

const baseSchema = z.array(
  z.object({ conversation_id: z.string(), contact_id: z.string(), caixa: z.string(), troca_de: z.string().nullable() }),
);

export async function GET(req: NextRequest): Promise<Response> {
  const a = await autorizar("manager");
  if (!a.ok) return a.resposta;
  const q = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) return fail("validation_failed", a.t("Query inválida."), 422, { requestId: a.requestId });
  try {
    const admin = createAdminClient();
    const { fuso } = await lerContexto(admin, a.orgId);
    const { inicio, fim } = limitesDoDia(q.data.dia, fuso);
    let consulta = admin
      .rpc("fn_conversas_do_dia_base", { p_org: a.orgId, p_inicio: inicio.toISOString(), p_fim: fim.toISOString() })
      .select("conversation_id, contact_id, caixa, troca_de")
      .is("exclusao", null);
    if (q.data.tipo === "novos") consulta = consulta.eq("chegada", "novo");
    else if (q.data.tipo === "trocas") consulta = consulta.not("troca_de", "is", null);
    else consulta = consulta.eq("do_cliente", true).eq("respondida", false);
    const [{ data, error }, caixas] = await Promise.all([consulta.limit(200), lerCaixas(admin, a.orgId)]);
    if (error) throw new Error(error.message);
    const linhas = baseSchema.parse(data ?? []);

    const { data: pessoas, error: erroPessoas } = linhas.length
      ? await admin
          .from("contacts")
          .select("id, display_name, phone_number")
          .eq("organization_id", a.orgId)
          .in("id", linhas.map((l) => l.contact_id))
      : { data: [], error: null };
    if (erroPessoas) throw new Error(erroPessoas.message);
    const nomes = new Map(
      ((pessoas ?? []) as Array<{ id: string; display_name: string | null; phone_number: string | null }>).map((p) => [
        p.id,
        p.display_name || p.phone_number,
      ]),
    );
    const nomeDaCaixa = (c: string | null) => caixas.find((x) => x.caixa === c)?.nome ?? null;
    return ok(
      linhas.map((l) => ({
        conversation_id: l.conversation_id,
        nome: nomes.get(l.contact_id) ?? null,
        caixa: nomeDaCaixa(l.caixa),
        de: nomeDaCaixa(l.troca_de),
      })),
      { requestId: a.requestId },
    );
  } catch (err) {
    return falhou(a, "lista", err);
  }
}
