/**
 * O QUE OCUPA A AGENDA DO ELEMENTAL CLINIC SEM SER ATENDIMENTO DE UM CLIENTE.
 *
 * Expediente, pausa, folga, feriado, bloqueio e pedido ainda não aceito existem
 * só lá. Sem eles
 * aqui, a busca de horários livres (tela, link público e agente de IA) ofereceria
 * uma hora em que a pessoa não atende.
 *
 * Eles viram linhas de `calendar_availability_exceptions` ("Dias fora da
 * rotina"), que o motor de horários já respeita. Só o HORÁRIO atravessa: motivo
 * e título ficam no Elemental Clinic.
 *
 * ─── De quem é cada linha ─────────────────────────────────────────────────
 *
 * A tabela não tem coluna de origem, então a linha da ponte se reconhece pelo
 * texto fixo de `reason`. O que a equipe cadastrou à mão (qualquer outro motivo)
 * nunca é alterado nem apagado daqui.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { fusoDasExcecoes } from "@/lib/agenda/fechamentos-na-grade";
import { instanteDe, partesNoFuso } from "@/lib/agenda/fuso";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

export const MOTIVO_DA_PONTE = "Bloqueado no Elemental Clinic";
export const MAXIMO_DE_FAIXAS = 400;
export const MAXIMO_DE_DIAS = 31;

const DIA_MS = 86_400_000;
const dia = z.string().date();
const instante = z.string().datetime({ offset: true });

export const ocuparSchema = z.object({
  acao: z.literal("ocupar"),
  owner_user_id: z.string().uuid(),
  /** Período inteiro que este pedido descreve, dias locais, os dois inclusive. */
  de: dia,
  ate: dia,
  /** Tudo o que ocupa o período. Vazio = nada ocupa: limpa o que a ponte gravou. */
  faixas: z.array(z.object({ inicio: instante, fim: instante })).max(MAXIMO_DE_FAIXAS),
});
export type Ocupar = z.infer<typeof ocuparSchema>;

export type FaixaDoDia = { exception_date: string; start_minute: number; end_minute: number };

const emMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** Instantes viram minutos do dia local, um pedaço por dia, sem sobreposição. */
export function faixasPorDia(pedido: Pick<Ocupar, "de" | "ate" | "faixas">, fuso: string): FaixaDoDia[] {
  const intervalos = pedido.faixas
    .map((f) => ({ a: Date.parse(f.inicio), b: Date.parse(f.fim) }))
    .filter((f) => f.b > f.a)
    .sort((x, y) => x.a - y.a);
  const inicioDoDia = (ms: number) => {
    const d = new Date(ms);
    return instanteDe({ ano: d.getUTCFullYear(), mes: d.getUTCMonth() + 1, dia: d.getUTCDate() }, fuso).getTime();
  };
  const saida: FaixaDoDia[] = [];
  for (let ms = emMs(pedido.de); ms <= emMs(pedido.ate); ms += DIA_MS) {
    const comeca = inicioDoDia(ms);
    const termina = inicioDoDia(ms + DIA_MS);
    const exception_date = new Date(ms).toISOString().slice(0, 10);
    const minuto = (t: number, arredonda: (n: number) => number) => {
      const p = partesNoFuso(new Date(t), fuso);
      return p.hora * 60 + arredonda(p.minuto + p.segundo / 60);
    };
    let ultima: FaixaDoDia | null = null;
    for (const f of intervalos) {
      if (f.b <= comeca || f.a >= termina) continue;
      const start_minute = f.a <= comeca ? 0 : minuto(f.a, Math.floor);
      const end_minute = f.b >= termina ? 1440 : minuto(f.b, Math.ceil);
      if (end_minute <= start_minute) continue;
      if (ultima && start_minute <= ultima.end_minute) {
        ultima.end_minute = Math.max(ultima.end_minute, end_minute);
        continue;
      }
      ultima = { exception_date, start_minute, end_minute };
      saida.push(ultima);
    }
  }
  return saida;
}

type LinhaGravada = FaixaDoDia & { id: string; reason: string | null };

/**
 * Deixa o período igual ao pedido. Repetir o mesmo pedido não escreve nada.
 *
 * Ordem de propósito: grava o que falta ANTES de apagar o que sobrou. Se algo
 * falhar no meio, sobra horário fechado, nunca horário bloqueado oferecido.
 */
export async function gravarBloqueios(supabase: SupabaseClient, ctx: HandlerCtx, input: Ocupar) {
  const falhou = (mensagem: string) => new ApiError(500, "internal_error", undefined, ctx.requestId, mensagem);
  const dias = (emMs(input.ate) - emMs(input.de)) / DIA_MS + 1;
  if (dias < 1 || dias > MAXIMO_DE_DIAS) {
    throw new ApiError(422, "validation_failed", undefined, ctx.requestId,
      `O período precisa ter de 1 a ${MAXIMO_DE_DIAS} dias.`);
  }

  const org = ctx.organization_id;
  const [membro, jornada, organizacao, gravadas] = await Promise.all([
    supabase.from("user_organizations").select("user_id")
      .eq("organization_id", org).eq("user_id", input.owner_user_id).is("revoked_at", null).maybeSingle(),
    supabase.from("attendant_availability").select("schedule")
      .eq("organization_id", org).eq("user_id", input.owner_user_id).maybeSingle(),
    supabase.from("organizations").select("timezone").eq("id", org).maybeSingle(),
    supabase.from("calendar_availability_exceptions")
      .select("id, exception_date, start_minute, end_minute, reason")
      .eq("organization_id", org).eq("user_id", input.owner_user_id)
      .gte("exception_date", input.de).lte("exception_date", input.ate),
  ]);
  // Sem saber o fuso ou o que já está gravado, não se mexe na agenda de ninguém.
  const erro = membro.error ?? jornada.error ?? organizacao.error ?? gravadas.error;
  if (erro) throw falhou(erro.message);
  // Quem saiu da equipe só pode ser LIMPO: a ponte desfaz o que gravou para ele.
  if (!membro.data && input.faixas.length > 0) {
    throw new ApiError(422, "agenda_sem_responsavel", undefined, ctx.requestId,
      "O responsável escolhido não faz parte desta organização.");
  }

  const daOrganizacao = fusoUtilizavel((organizacao.data as { timezone?: string | null } | null)?.timezone);
  const fuso = fusoDasExcecoes((jornada.data as { schedule?: unknown } | null)?.schedule, daOrganizacao);
  const linhas = (gravadas.data ?? []) as LinhaGravada[];
  const chave = (f: Pick<FaixaDoDia, "exception_date" | "start_minute">) => `${f.exception_date}|${f.start_minute}`;
  const daEquipe = new Set(linhas.filter((l) => l.reason !== MOTIVO_DA_PONTE).map(chave));
  const daPonte = new Map(linhas.filter((l) => l.reason === MOTIVO_DA_PONTE).map((l) => [chave(l), l]));

  const novas: FaixaDoDia[] = [];
  const mantidas = new Set<string>();
  let mudou = 0;
  for (const f of faixasPorDia(input, fuso)) {
    // A UNIQUE é (pessoa, dia, minuto inicial). Se a equipe já usa este início, a
    // faixa da ponte começa um minuto depois: continua fechando qualquer horário
    // que comece aqui, e a linha da equipe fica como está.
    while (daEquipe.has(chave(f)) && f.start_minute < f.end_minute) f.start_minute++;
    if (f.start_minute >= f.end_minute) continue;
    const atual = daPonte.get(chave(f));
    if (!atual) { novas.push(f); continue; }
    mantidas.add(atual.id);
    if (atual.end_minute === f.end_minute) continue;
    const { error } = await supabase.from("calendar_availability_exceptions")
      .update({ end_minute: f.end_minute }).eq("organization_id", org).eq("id", atual.id);
    if (error) throw falhou(error.message);
    mudou++;
  }

  if (novas.length > 0) {
    const { error } = await supabase.from("calendar_availability_exceptions").insert(
      novas.map((f) => ({ ...f, organization_id: org, user_id: input.owner_user_id, is_unavailable: true, reason: MOTIVO_DA_PONTE })),
    );
    // 23505: alguém da equipe fechou o mesmo início agora. O EC repete o pedido.
    if (error?.code === "23505") {
      throw new ApiError(409, "conflict", undefined, ctx.requestId, "A agenda mudou agora. Tente de novo.");
    }
    if (error) throw falhou(error.message);
  }
  const sobras = [...daPonte.values()].filter((l) => !mantidas.has(l.id)).map((l) => l.id);
  // Em lotes: a lista de ids vai no endereço do pedido ao banco.
  for (let i = 0; i < sobras.length; i += 100) {
    const { error } = await supabase.from("calendar_availability_exceptions")
      .delete().eq("organization_id", org).eq("reason", MOTIVO_DA_PONTE).in("id", sobras.slice(i, i + 100));
    if (error) throw falhou(error.message);
  }

  if (novas.length + mudou + sobras.length > 0) {
    void audit({
      action: "agenda.bloqueios_da_ponte",
      actorApiTokenId: ctx.apiTokenId ?? null,
      organizationId: org,
      resourceType: "calendar_availability_exception",
      resourceId: null,
      requestId: ctx.requestId,
      metadata: { dono: input.owner_user_id, de: input.de, ate: input.ate, novas: novas.length, mudadas: mudou, removidas: sobras.length },
    });
  }
  return { ocupados: novas.length + mantidas.size };
}
