import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK } from "@/lib/auth/types";
import { notasPorAtendente, segundaDaSemana, type LinhaDeNota } from "@/lib/followup-de-anuncios/desempenho";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

/**
 * GET /api/v1/metrics/auditoria — a nota da auditoria do atendimento por
 * atendente, no período da tela Desempenho (etapa 2 do desenho; spec
 * followup-de-anuncios §3.2).
 *
 * ## Quem vê
 *
 * Piso `agent`, como `/metrics/attendants`. Gerente ou acima vê a equipe toda e
 * pode filtrar por `owner_user_id`; o atendente vê só a própria linha (o filtro
 * é forçado para ele, e a linha do agente de IA não vem). Nenhuma justificativa,
 * evidência ou texto de conversa sai por aqui: só contagem, média e faixas.
 *
 * ## Período
 *
 * A auditoria é semanal (`semana` = segunda-feira). Entra toda semana que
 * começa entre a segunda-feira da semana de `from` e a data de `to`. Sem
 * período, as últimas 4 semanas.
 */

export const dynamic = "force-dynamic";

const querySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  owner_user_id: z.string().uuid().optional(),
});

const LIMITE_DE_LINHAS = 5000;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "metrics" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    owner_user_id: url.searchParams.get("owner_user_id") ?? undefined,
  });
  if (!parsed.success) return fail("validation_failed", t("Período inválido."), 422, { requestId });

  const gerente = ROLE_RANK[authz.org.role] >= ROLE_RANK.manager;
  const dono = gerente ? (parsed.data.owner_user_id ?? null) : authz.user.id;
  const agora = new Date();
  const ate = (parsed.data.to ?? agora.toISOString()).slice(0, 10);
  const desde = segundaDaSemana(
    (parsed.data.from ?? new Date(agora.getTime() - 27 * 86_400_000).toISOString()).slice(0, 10),
  );

  const admin = createAdminClient();
  let consulta = admin
    .from("auditorias_de_atendimento")
    .select("atendente_user_id, autor, nota, nota_final, nota_revisada")
    .eq("organization_id", authz.org.orgId)
    .gte("semana", desde)
    .lte("semana", ate)
    .limit(LIMITE_DE_LINHAS);
  // `autor` nulo é auditoria anterior à 9637: era sempre de pessoa.
  if (dono) consulta = consulta.eq("atendente_user_id", dono).or("autor.is.null,autor.neq.agente");
  const { data, error } = await consulta;
  if (error) return fail("internal_error", t("Não foi possível ler as notas da auditoria."), 500, { requestId });

  const linhas = notasPorAtendente((data ?? []) as LinhaDeNota[]);
  const nomes = await nomesDosAtendentesCom(admin, authz.org.orgId, linhas.map((l) => l.user_id));
  return ok(
    {
      semanas: { desde, ate },
      owner_user_id: dono,
      atendentes: linhas.map((l) => ({ ...l, nome: l.user_id ? (nomes.get(l.user_id) ?? null) : null })),
    },
    { requestId },
  );
}
