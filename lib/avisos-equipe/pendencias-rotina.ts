/**
 * A rodada dos avisos de pendência de UMA empresa: lê, decide (`pendencias.ts`),
 * reserva no registro e agenda o envio. Chamada de 5 em 5 minutos pelo cron.
 *
 * A reserva vem ANTES do envio e tem chave única: duas rodadas ao mesmo tempo
 * não mandam o mesmo aviso. Se o agendamento falha, a reserva é desfeita e a
 * próxima rodada tenta de novo.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { instanteDe } from "@/lib/agenda/fuso";
import { agendarParaAEquipe } from "@/lib/avisos-equipe/enviar-a-equipe";
import {
  ALCANCE_DA_ABERTURA_MS,
  chaveDaEspera,
  decidirAvisos,
  type AvisoDecidido,
  type EnvioFeito,
  type EsperaAberta,
  type FalaCurta,
  type MembroDosAvisos,
  type OpcoesDosAvisos,
} from "@/lib/avisos-equipe/pendencias";
import { dataLocal, horaEDiaLocal } from "@/lib/avisos-equipe/relatorio-do-dia";
import { lerEstadoDoCanal } from "@/lib/channels/estado";
import { samePhone } from "@/lib/channels/phone-variants";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { lerHorarioComercial, RelogioComercial } from "@/lib/horario-comercial/horario";
import { logger } from "@/lib/logger";

export interface ConfigDosAvisos extends OpcoesDosAvisos {
  organization_id: string;
  channel_session_id: string | null;
  ligado_em: string;
  configurado_por: string | null;
}

export type MotivoDeNaoAvisar = "sem_horario" | "fechado" | "sem_conexao" | "conexao_fora_do_ar" | "sem_autor" | "ninguem_recebe";

export interface ResultadoDosAvisos {
  enviados: number;
  falhas: number;
  motivo?: MotivoDeNaoAvisar;
}

const TITULO: Record<AvisoDecidido["tipo"], string> = {
  sem_resposta: "Clientes sem resposta",
  abertura: "Pendências do dia",
  gestor: "Resumo do gestor",
};

interface LinhaDaEspera {
  conversation_id: string;
  channel_session_id: string | null;
  responsavel: string | null;
  nome: string | null;
  display_name: string | null;
  chegou: string;
  textos: FalaCurta[] | null;
}

function ouErro<T>(r: { data: T | null; error: { message: string } | null }, oque: string): T {
  if (r.error || r.data === null) throw new Error(`${oque}: ${r.error?.message ?? "sem dados"}`);
  return r.data;
}

/** A equipe que participa dos avisos, com as conexões de cada pessoa. */
export async function lerMembrosDosAvisos(admin: SupabaseClient, org: string): Promise<MembroDosAvisos[]> {
  const [membros, conexoes] = await Promise.all([
    admin
      .from("equipe_avisos")
      .select("id, nome, telefone, user_id, gestor, recebe_pendencias")
      .eq("organization_id", org)
      .eq("ativo", true)
      .is("arquivado_em", null)
      .order("nome"),
    admin.from("equipe_conexoes").select("membro_id, channel_session_id").eq("organization_id", org),
  ]);
  const ligacoes = ouErro(conexoes, "conexoes") as { membro_id: string; channel_session_id: string }[];
  return (ouErro(membros, "equipe") as Omit<MembroDosAvisos, "conexoes">[]).map((m) => ({
    ...m,
    conexoes: ligacoes.filter((l) => l.membro_id === m.id).map((l) => l.channel_session_id),
  }));
}

export async function avisarPendencias(
  admin: SupabaseClient,
  cfg: ConfigDosAvisos,
  empresa: { settings: unknown; timezone: string | null },
  linkBase: string,
  agora: Date = new Date(),
  sortear: () => number = Math.random,
): Promise<ResultadoDosAvisos> {
  const org = cfg.organization_id;
  const nada = (motivo: MotivoDeNaoAvisar): ResultadoDosAvisos => ({ enviados: 0, falhas: 0, motivo });

  const horario = lerHorarioComercial(empresa.settings);
  if (!horario) return nada("sem_horario");
  const tz = empresa.timezone || "America/Sao_Paulo";
  const relogio = new RelogioComercial(horario, tz);
  const expediente = relogio.expedienteDe(agora.getTime());
  // Uma hora depois de fechar ainda cobre o resumo do gestor do sábado, às 12h.
  if (!expediente || agora.getTime() < expediente.abre || agora.getTime() >= expediente.fecha + 3_600_000) return nada("fechado");
  if (!cfg.configurado_por) return nada("sem_autor");
  if (!cfg.channel_session_id) return nada("sem_conexao");

  const { data: canal, error: erroDoCanal } = await admin
    .from("channel_sessions")
    .select("status, phone_number")
    .eq("organization_id", org)
    .eq("id", cfg.channel_session_id)
    .maybeSingle();
  if (erroDoCanal) throw new Error(`conexao: ${erroDoCanal.message}`);
  // Conexão fora do ar já tem o próprio aviso na Central.
  if (!canal || !lerEstadoDoCanal(canal.status as string | null).utilizavel) return nada("conexao_fora_do_ar");

  const [equipe, vinculos] = await Promise.all([
    lerMembrosDosAvisos(admin, org),
    admin.from("user_organizations").select("user_id").eq("organization_id", org).is("revoked_at", null).limit(1000),
  ]);
  const comAcesso = new Set((ouErro(vinculos, "vinculos") as { user_id: string }[]).map((v) => v.user_id));
  const membros = equipe
    // Quem perdeu o acesso ao CRM não recebe mais nada, nem segura a espera: ela segue para a conexão ou o gestor.
    .filter((m) => m.user_id === null || comAcesso.has(m.user_id))
    // Quem usa no celular o número que envia não tem como receber dele mesmo.
    .map((m) => (samePhone(m.telefone, (canal.phone_number as string | null) ?? "") ? { ...m, recebe_pendencias: false } : m));
  const recebem = membros.filter((m) => m.recebe_pendencias);
  if (!recebem.length) return nada("ninguem_recebe");

  const dia = dataLocal(agora, tz);
  const { hora } = horaEDiaLocal(agora, tz);
  const [ano, mes, d] = dia.split("-").map(Number) as [number, number, number];
  const parede = {
    dia,
    hora,
    instanteDe: (hhmm: string) => {
      const [h, minuto] = hhmm.split(":").map(Number) as [number, number];
      return instanteDe({ ano, mes, dia: d, hora: h, minuto }, tz).getTime();
    },
  };
  const inicioDoDia = parede.instanteDe("00:00");
  // Uma espera mais velha que isto já foi avisada e resumida: não volta sozinha.
  const desde = new Date(Math.max(Date.parse(cfg.ligado_em), agora.getTime() - 2 * ALCANCE_DA_ABERTURA_MS)).toISOString();

  const usuarios = recebem.map((m) => m.user_id).filter((u): u is string => u !== null);
  const [esperas, envios, tarefas] = await Promise.all([
    admin.rpc("fn_esperas_abertas", { p_org: org, p_desde: desde }).limit(1000),
    admin
      .from("avisos_de_pendencia_envios")
      .select("membro_id, tipo, chave, created_at")
      .eq("organization_id", org)
      .gte("created_at", new Date(inicioDoDia).toISOString()),
    cfg.abertura && usuarios.length
      ? admin
          .from("crm_tasks")
          .select("assigned_to")
          .eq("organization_id", org)
          .in("status", ["pending", "in_progress"])
          .in("assigned_to", usuarios)
          .lt("due_date", new Date(inicioDoDia).toISOString())
          .limit(1000)
      : { data: [], error: null },
  ]);
  const abertas: EsperaAberta[] = (ouErro(esperas, "esperas") as LinhaDaEspera[]).map((e) => ({
    conversation_id: e.conversation_id,
    channel_session_id: e.channel_session_id,
    responsavel: e.responsavel,
    nome: nomeDoContato({ name: e.nome, display_name: e.display_name }),
    chegou: Date.parse(e.chegou),
    textos: e.textos ?? [],
  }));

  const jaAvisadas = new Set<string>();
  // Só as conversas em espera, em blocos: uma leitura única cortada no limite do
  // banco faria o mesmo cliente ser avisado de novo.
  const conversas = [...new Set(abertas.map((e) => e.conversation_id))];
  for (let i = 0; i < conversas.length; i += 50) {
    const { data, error } = await admin
      .from("avisos_de_pendencia_clientes")
      .select("membro_id, conversation_id, desde")
      .eq("organization_id", org)
      .in("conversation_id", conversas.slice(i, i + 50))
      .gte("desde", desde)
      .limit(1000);
    if (error) throw new Error(`avisadas: ${error.message}`);
    for (const a of (data ?? []) as { membro_id: string; conversation_id: string; desde: string }[]) {
      jaAvisadas.add(chaveDaEspera(a.membro_id, a.conversation_id, Date.parse(a.desde)));
    }
  }

  const tarefasAtrasadas = new Map<string, number>();
  for (const t of ouErro(tarefas as { data: { assigned_to: string }[] | null; error: { message: string } | null }, "tarefas")) {
    tarefasAtrasadas.set(t.assigned_to, (tarefasAtrasadas.get(t.assigned_to) ?? 0) + 1);
  }

  const avisos = decidirAvisos({
    agora: agora.getTime(),
    parede,
    relogio,
    opcoes: cfg,
    membros,
    esperas: abertas,
    enviosDeHoje: (ouErro(envios, "envios") as { membro_id: string; tipo: EnvioFeito["tipo"]; chave: string; created_at: string }[]).map((e) => ({
      membro_id: e.membro_id,
      tipo: e.tipo,
      chave: e.chave,
      em: Date.parse(e.created_at),
    })),
    jaAvisadas,
    tarefasAtrasadas,
    linkBase,
  });

  const resultado: ResultadoDosAvisos = { enviados: 0, falhas: 0 };
  let atraso = 0;
  for (const aviso of avisos) {
    const { data: reserva, error: erroDaReserva } = await admin
      .from("avisos_de_pendencia_envios")
      .insert({
        organization_id: org,
        membro_id: aviso.membro.id,
        tipo: aviso.tipo,
        chave: aviso.chave,
        clientes: aviso.clientes.length,
        tarefas: aviso.tarefas,
        created_at: agora.toISOString(),
      })
      .select("id")
      .single();
    if (erroDaReserva) {
      // 23505: outra rodada já mandou.
      if (erroDaReserva.code !== "23505") {
        resultado.falhas++;
        logger.error("[avisos-de-pendencia] reserva falhou", { org, erro: erroDaReserva.message });
      }
      continue;
    }
    try {
      const mensagem = await agendarParaAEquipe(admin, {
        organizationId: org,
        membro: aviso.membro,
        channelSessionId: cfg.channel_session_id,
        titulo: TITULO[aviso.tipo],
        texto: aviso.texto,
        quando: new Date(agora.getTime() + atraso),
        tz,
        assinadoPor: cfg.configurado_por,
      });
      await admin.from("avisos_de_pendencia_envios").update({ mensagem_agendada_id: mensagem }).eq("organization_id", org).eq("id", reserva.id);
      if (aviso.clientes.length) {
        const { error } = await admin.from("avisos_de_pendencia_clientes").upsert(
          aviso.clientes.map((c) => ({
            organization_id: org,
            membro_id: aviso.membro.id,
            conversation_id: c.conversation_id,
            desde: new Date(c.desde).toISOString(),
          })),
          { onConflict: "organization_id,membro_id,conversation_id,desde", ignoreDuplicates: true },
        );
        if (error) logger.error("[avisos-de-pendencia] clientes não registrados", { org, erro: error.message });
      }
      resultado.enviados++;
      // De 20 a 80 segundos entre uma pessoa e outra, para não sair em ritmo de robô.
      atraso += 20_000 + Math.floor(sortear() * 60_000);
    } catch (err) {
      resultado.falhas++;
      await admin.from("avisos_de_pendencia_envios").delete().eq("organization_id", org).eq("id", reserva.id);
      logger.error("[avisos-de-pendencia] aviso não agendado", { org, tipo: aviso.tipo, erro: err instanceof Error ? err.message : String(err) });
    }
  }
  return resultado;
}

/** O registro serve para não repetir aviso; depois de 90 dias não serve a mais nada. */
export async function expurgarRegistroDosAvisos(admin: SupabaseClient, agora: Date): Promise<void> {
  const limite = new Date(agora.getTime() - 90 * 86_400_000).toISOString();
  for (const tabela of ["avisos_de_pendencia_clientes", "avisos_de_pendencia_envios"]) {
    const { error } = await admin.from(tabela).delete().lt("created_at", limite);
    if (error) logger.error("[avisos-de-pendencia] expurgo falhou", { tabela, erro: error.message });
  }
}
