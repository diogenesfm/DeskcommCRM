import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { resumirAtendimento, type ConversaMedida, type QuemFalou } from "@/lib/horario-comercial/esperas";
import { lerHorarioComercial, RelogioComercial } from "@/lib/horario-comercial/horario";
import { traduzir } from "@/lib/i18n/dicionario";
import { janelaDoRelatorio } from "@/lib/relatorios/vendas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { fusoUtilizavel } from "@/lib/tempo/fusos";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

/**
 * GET /api/v1/metrics/atendimento — o painel Atendimento da tela Desempenho:
 * tempo de resposta no horário comercial, quem está sem resposta agora,
 * conversão dos novos contatos e tarefas no prazo.
 *
 * Piso `agent`. Gerente ou acima vê a equipe e filtra por `owner_user_id`; o
 * atendente vê só os próprios números (o filtro é forçado). O gerente lê pela
 * sessão (a RLS recorta também); o atendente, pelo cliente de serviço, para o
 * número dele ser o mesmo que o gerente vê: a conversa reaberta perde o
 * responsável e poderia sumir da RLS dele. Nenhum texto de conversa sai daqui.
 *
 * Sem horário comercial configurado, `horario` e `tempo` voltam `null`: a tela
 * pede a configuração em vez de mostrar tempo corrido com outro nome.
 */

export const dynamic = "force-dynamic";

const querySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  owner_user_id: z.string().uuid().optional(),
});

interface ConversaCrua {
  dono: string | null;
  aberta: boolean;
  falas: [number, "c" | "p" | "i", string | null][];
}

const QUEM: Record<ConversaCrua["falas"][number][1], QuemFalou> = { c: "cliente", p: "pessoa", i: "ia" };

function medidas(cruas: ConversaCrua[]): ConversaMedida[] {
  return cruas.map((c) => ({
    dono: c.dono,
    aberta: c.aberta,
    falas: c.falas.map(([em, quem, user]) => ({ em, quem: QUEM[quem], user })),
  }));
}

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
  const janela = parsed.success ? janelaDoRelatorio(parsed.data) : null;
  if (!parsed.success || !janela) return fail("validation_failed", t("Período inválido."), 422, { requestId });

  const gerente = roleAtLeast(authz.org.role, "manager");
  const dono = gerente ? (parsed.data.owner_user_id ?? null) : authz.user.id;
  const org = authz.org.orgId;

  const admin = createAdminClient();
  const leitor = gerente ? await createClient() : admin;
  const [empresa, dados] = await Promise.all([
    admin.from("organizations").select("settings, timezone").eq("id", org).maybeSingle(),
    leitor.rpc("fn_desempenho_do_atendimento", {
      p_org: org,
      p_from: janela.from.toISOString(),
      p_to: janela.to.toISOString(),
      ...(dono ? { p_owner: dono } : {}),
    }),
  ]);
  if (empresa.error || dados.error || !dados.data) {
    return fail("internal_error", t("Não foi possível calcular o atendimento."), 500, { requestId });
  }

  const bruto = dados.data as unknown as {
    conversas: ConversaCrua[];
    pendentes: ConversaCrua[];
    conversao: { novos: number; agendaram: number; com_proposta: number; compraram: number };
    tarefas: { com_prazo: number; no_prazo: number; em_atraso: number };
  };
  const horario = lerHorarioComercial(empresa.data?.settings);
  const resumo = horario
    ? resumirAtendimento({
        conversas: medidas(bruto.conversas),
        pendentes: medidas(bruto.pendentes),
        relogio: new RelogioComercial(horario, fusoUtilizavel(empresa.data?.timezone)),
        de: janela.from.getTime(),
        ate: janela.to.getTime(),
        agora: Date.now(),
        dono,
      })
    : null;

  const ids = (resumo?.atendentes ?? []).flatMap((a) => (a.user_id ? [a.user_id] : []));
  const nomes = await nomesDosAtendentesCom(admin, org, ids);

  return ok(
    {
      window: { from: janela.from.toISOString(), to: janela.to.toISOString() },
      owner_user_id: dono,
      horario,
      tempo: resumo && {
        ...resumo,
        atendentes: resumo.atendentes.map((a) => ({ ...a, nome: a.user_id ? (nomes.get(a.user_id) ?? null) : null })),
      },
      conversao: bruto.conversao,
      tarefas: bruto.tarefas,
    },
    { requestId },
  );
}
